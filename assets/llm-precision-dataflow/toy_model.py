"""A reproducible arithmetic model for an LLM precision article.

This is NOT a complete Transformer, nor a simulation of any GPU kernel.
All reference arithmetic below uses Python's binary64 float. The model has
one causal attention head, no positions/norm/MLP/residuals/biases, and three
tokens. One output coefficient is trained; every other parameter is frozen.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
import struct


ROOT = Path(__file__).resolve().parent
VOCAB = ["我", "爱", "猫"]
EMBEDDING = [[1.0, 0.0], [0.0, 1.0], [1.0, 1.0]]
IDENTITY = [[1.0, 0.0], [0.0, 1.0]]


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def row_matmul(x, weights):
    return [sum(x[i] * weights[i][j] for i in range(len(x)))
            for j in range(len(weights[0]))]


def softmax(values):
    maximum = max(values)
    exps = [math.exp(x - maximum) for x in values]
    total = sum(exps)
    return [x / total for x in exps]


def make_model(w=1.0):
    return {
        "embedding": EMBEDDING,
        "Wq": IDENTITY, "Wk": IDENTITY, "Wv": IDENTITY,
        "Wout": [[0.0, 1.0, 0.0], [0.0, 0.0, w]],
    }


def projection(token_id, model):
    x = model["embedding"][token_id]
    return {name: row_matmul(x, model["W" + name.lower()])
            for name in ["Q", "K", "V"]}


def attention_step(token_id, past_k, past_v, model):
    current = projection(token_id, model)
    keys = past_k + [current["K"]]
    values = past_v + [current["V"]]
    return attend(current["Q"], keys, values, model)


def attend(query, keys, values, model):
    scores = [dot(query, k) / math.sqrt(2.0) for k in keys]
    probabilities = softmax(scores)
    hidden = [sum(p * v[j] for p, v in zip(probabilities, values))
              for j in range(2)]
    logits = row_matmul(hidden, model["Wout"])
    token_probabilities = softmax(logits)
    selected = max(range(len(logits)), key=logits.__getitem__)
    return {
        "Q": query, "K_cache": keys, "V_cache": values,
        "attention_scores": scores,
        "attention_probabilities": probabilities,
        "attention_output": hidden, "logits": logits,
        "token_probabilities": token_probabilities,
        "selected_id": selected, "selected_token": VOCAB[selected],
    }


def forward_sequence(token_ids, model):
    keys, values, positions = [], [], []
    for token_id in token_ids:
        result = attention_step(token_id, keys, values, model)
        positions.append(result)
        keys, values = result["K_cache"], result["V_cache"]
    return positions


def loss_and_gradient(w):
    # Input IDs [我, 爱], shifted targets [爱, 猫]. Mean over two positions.
    model = make_model(w)
    positions = forward_sequence([0, 1], model)
    targets = [1, 2]
    losses = [-math.log(pos["token_probabilities"][target])
              for pos, target in zip(positions, targets)]
    # Wout[1][2] only affects the 猫 logit: z_cat = h[1] * w.
    per_position_gradients = [
        pos["attention_output"][1]
        * (pos["token_probabilities"][2] - float(target == 2))
        for pos, target in zip(positions, targets)
    ]
    return {
        "positions": positions, "target_ids": targets,
        "losses": losses, "mean_loss": sum(losses) / len(losses),
        "per_position_gradients": per_position_gradients,
        "gradient": sum(per_position_gradients) / len(per_position_gradients),
    }


def quantize_int4_rows(rows, scale):
    # Symmetric zero-point-0 coding, range [-8,7], nearest-even rounding.
    assert scale > 0 and all(len(row) == 2 for row in rows)
    codes = [[max(-8, min(7, round(x / scale))) for x in row] for row in rows]
    reconstructed = [[q * scale for q in row] for row in codes]
    # One row here has two numbers, low nibble first; this is our demo layout.
    packed = [((row[0] & 15) | ((row[1] & 15) << 4)) for row in codes]
    # Decode the actual bytes, including signed 4-bit two's-complement codes.
    unpacked = []
    for byte in packed:
        nibbles = [byte & 15, (byte >> 4) & 15]
        unpacked.append([q - 16 if q >= 8 else q for q in nibbles])
    reconstructed_from_bytes = [[q * scale for q in row] for row in unpacked]
    assert unpacked == codes
    assert reconstructed_from_bytes == reconstructed
    return {
        "scale": scale, "zero_point": 0, "codes": codes,
        "packed_uint8": packed, "packed_hex": [f"0x{x:02x}" for x in packed],
        "unpacked_codes": unpacked, "reconstructed": reconstructed_from_bytes,
        "packed_round_trip_verified": True,
    }


def round_to_bf16(value):
    # Convert binary32 to BF16, round to nearest, ties to even.
    bits, = struct.unpack("<I", struct.pack("<f", value))
    top = ((bits + 0x7FFF + ((bits >> 16) & 1)) >> 16) & 0xFFFF
    restored, = struct.unpack("<f", struct.pack("<I", top << 16))
    return {"value": restored, "hex": f"0x{top:04x}"}


def export_and_load_bf16(model):
    """Actually serialize 24 parameters as 48 bytes, then decode them again.

    This tiny raw format is invented for this example, NOT Safetensors/GGUF.
    Values are BF16, row-major, little-endian; JSON metadata supplies shapes.
    """
    payload = bytearray()
    metadata = {"format": "teaching-raw-bf16", "byte_order": "little", "tensors": {}}
    for name in ["embedding", "Wq", "Wk", "Wv", "Wout"]:
        matrix = model[name]
        begin = len(payload)
        for row in matrix:
            for value in row:
                bf16 = round_to_bf16(value)
                payload.extend(struct.pack("<H", int(bf16["hex"], 16)))
        metadata["tensors"][name] = {
            "shape": [len(matrix), len(matrix[0])],
            "dtype": "BF16", "byte_offsets": [begin, len(payload)],
        }
    assert len(payload) == 48
    (ROOT / "checkpoint.bin").write_bytes(payload)
    (ROOT / "checkpoint.meta.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")

    loaded_meta = json.loads((ROOT / "checkpoint.meta.json").read_text(encoding="utf-8"))
    loaded_bytes = (ROOT / "checkpoint.bin").read_bytes()
    loaded = {}
    for name, info in loaded_meta["tensors"].items():
        start, end = info["byte_offsets"]
        flat = [struct.unpack("<f", struct.pack("<I", item[0] << 16))[0]
                for item in struct.iter_unpack("<H", loaded_bytes[start:end])]
        rows, columns = info["shape"]
        loaded[name] = [flat[r * columns:(r + 1) * columns] for r in range(rows)]
    return loaded, loaded_meta, loaded_bytes


def scalar_int4(value, scale=0.25):
    code = max(-8, min(7, round(value / scale)))
    return {"code": code, "value": code * scale}


def qat_example(deployed_w):
    """Quantization-aware toy training with identity straight-through gradient.

    The forward uses the quantized-and-reconstructed w; the backward replaces
    its derivative with 1. This is an approximate gradient, not the derivative
    of round(). Python float is the master state, so small updates accumulate.
    """
    scale, learning_rate, master = 0.25, 0.5, 1.0
    steps = []
    for step in range(1, 4):
        before = master
        quantized = scalar_int4(before, scale)
        result = loss_and_gradient(quantized["value"])
        gradient = result["gradient"]  # multiplied by STE derivative 1
        master = before - learning_rate * gradient
        after = scalar_int4(master, scale)
        steps.append({
            "step": step, "master_before": before,
            "forward_code": quantized["code"], "forward_w": quantized["value"],
            "forward_mean_loss": result["mean_loss"],
            "STE_gradient": gradient, "update": -learning_rate * gradient,
            "master_after": master, "next_forward_code": after["code"],
            "next_forward_w": after["value"],
        })
    # A deliberately bad comparator: immediately round the update state back
    # into INT4 too. Here both small updates vanish, so the parameter is stuck.
    rounded_master = 1.0
    lost_updates = []
    for step in range(1, 4):
        gradient = loss_and_gradient(rounded_master)["gradient"]
        attempted = rounded_master - learning_rate * gradient
        rounded_master = scalar_int4(attempted, scale)["value"]
        lost_updates.append({"step": step, "attempted_update_result": attempted,
                             "stored_w": rounded_master})
    ptq = scalar_int4(deployed_w, scale)
    # A fair same-step reference, separate from the single-step main story.
    ordinary_w = 1.0
    ordinary_steps = []
    for step in range(1, 4):
        before = ordinary_w
        ordinary = loss_and_gradient(before)
        ordinary_w = before - learning_rate * ordinary["gradient"]
        ordinary_steps.append({"step": step, "w_before": before,
                               "mean_loss": ordinary["mean_loss"],
                               "gradient": ordinary["gradient"], "w_after": ordinary_w})
    ordinary_bf16 = round_to_bf16(ordinary_w)
    ordinary_ptq = scalar_int4(ordinary_bf16["value"], scale)
    # Ties-to-even is verified explicitly for positive and negative ties.
    tie_cases = {1.125: 1.0, 1.375: 1.5, -1.125: -1.0, -1.375: -1.5}
    for value, expected in tie_cases.items():
        assert scalar_int4(value, scale)["value"] == expected
    assert steps[0]["next_forward_w"] == 1.0
    assert steps[1]["next_forward_w"] == 1.25
    assert all(row["stored_w"] == 1.0 for row in lost_updates)
    final_quantized = scalar_int4(master, scale)
    assert final_quantized["value"] == ordinary_ptq["value"]
    eps = 1e-6
    discrete_finite_difference = (
        loss_and_gradient(scalar_int4(1.0 + eps, scale)["value"])["mean_loss"]
        - loss_and_gradient(scalar_int4(1.0 - eps, scale)["value"])["mean_loss"]
    ) / (2 * eps)
    assert discrete_finite_difference == 0.0
    return {
        "scale": scale, "zero_point": 0, "rounding": "nearest, ties to even",
        "learning_rate": learning_rate, "initial_master": 1.0,
        "steps": steps, "final_master": master, "final_quantized": final_quantized,
        "final_quantized_mean_loss": loss_and_gradient(final_quantized["value"])["mean_loss"],
        "PTQ_from_deployed_BF16": {"source_w": deployed_w, **ptq,
                                  "mean_loss": loss_and_gradient(ptq["value"])["mean_loss"],
                                  "training_steps": 1,
                                  "note": "Main story checkpoint after ONE ordinary update; do not compare this with three-step QAT as a quality experiment."},
        "same_training_steps_PTQ": {
            "ordinary_training_steps": ordinary_steps, "learning_rate": learning_rate,
            "master_after_three_steps": ordinary_w, "BF16_export": ordinary_bf16,
            "PTQ": ordinary_ptq,
            "PTQ_mean_loss": loss_and_gradient(ordinary_ptq["value"])["mean_loss"],
            "note": "Three ordinary updates versus three QAT updates, both starting from w=1 and using lr=0.5. Both end on the same INT4 grid point here.",
        },
        "rounding_master_after_every_update": lost_updates,
        "true_local_discrete_gradient_near_w_1": discrete_finite_difference,
        "tie_cases": [{"input": x, "reconstructed": y} for x, y in tie_cases.items()],
        "boundary": "At w=1.125, nearest-even still chooses 1; values just above 1.125 choose 1.25.",
        "interpretation": "Demonstrates quantized forward feedback and accumulated master updates. It does NOT show QAT superiority: with three updates on each side, QAT and ordinary-training-then-PTQ end at the same quantized value.",
    }


def main():
    # Exercise every signed INT4 code, not just the nonnegative cache example.
    code_rows = [[float(q), float(q + 1)] for q in range(-8, 8, 2)]
    quantize_int4_rows(code_rows, scale=1.0)
    signed_example = quantize_int4_rows([[1.25, -0.75], [-2.0, 1.75]], scale=0.25)
    assert signed_example["packed_uint8"] == [0xD5, 0x78]
    initial_w = 1.0
    train = loss_and_gradient(initial_w)
    learning_rate = 0.5
    updated_w = initial_w - learning_rate * train["gradient"]
    after_train = loss_and_gradient(updated_w)
    epsilon = 1e-6
    finite_difference = (
        loss_and_gradient(initial_w + epsilon)["mean_loss"]
        - loss_and_gradient(initial_w - epsilon)["mean_loss"]
    ) / (2 * epsilon)
    assert abs(finite_difference - train["gradient"]) < 1e-8
    assert after_train["mean_loss"] < train["mean_loss"]

    checkpoint = {
        "purpose": "Teaching JSON checkpoint; not a production model format",
        "arithmetic": "Python binary64 reference; no GPU rounding simulation",
        "vocabulary": VOCAB,
        "trainable_parameter": "Wout[1][2]",
        "frozen_parameters": "all other values",
        "model": make_model(updated_w),
    }
    checkpoint_path = ROOT / "toy_checkpoint.json"
    checkpoint_path.write_text(json.dumps(checkpoint, ensure_ascii=False, indent=2), encoding="utf-8")
    # The inference path really reloads the exported parameter values.
    loaded = json.loads(checkpoint_path.read_text(encoding="utf-8"))["model"]
    prefill_positions = forward_sequence([0, 1], loaded)
    prefill = prefill_positions[-1]
    first_id = prefill["selected_id"]
    decode = attention_step(first_id, prefill["K_cache"], prefill["V_cache"], loaded)
    # Recomputing the whole causal prefix must match cached execution.
    full_prefix = forward_sequence([0, 1, first_id], loaded)[-1]
    assert decode == full_prefix

    scale = 0.3
    k_quant = quantize_int4_rows(decode["K_cache"], scale)
    v_quant = quantize_int4_rows(decode["V_cache"], scale)
    v_only = attend(decode["Q"], decode["K_cache"], v_quant["reconstructed"], loaded)
    kv_quant = attend(decode["Q"], k_quant["reconstructed"], v_quant["reconstructed"], loaded)
    # Encoding is stable under repeated reads: no additional encode/decode pass.
    reread = [[q * scale for q in row] for row in v_quant["codes"]]
    assert reread == v_quant["reconstructed"]
    bf16_w = round_to_bf16(updated_w)
    bf16_model, bf16_metadata, bf16_payload = export_and_load_bf16(make_model(updated_w))
    assert bf16_model == make_model(bf16_w["value"])
    bf16_prefill = forward_sequence([0, 1], bf16_model)[-1]
    bf16_decode = attention_step(bf16_prefill["selected_id"], bf16_prefill["K_cache"], bf16_prefill["V_cache"], bf16_model)
    assert bf16_decode == forward_sequence([0, 1, bf16_prefill["selected_id"]], bf16_model)[-1]
    bf16_quant_k = quantize_int4_rows(bf16_decode["K_cache"], scale)
    bf16_quant_v = quantize_int4_rows(bf16_decode["V_cache"], scale)
    bf16_quant_decode = attend(bf16_decode["Q"], bf16_quant_k["reconstructed"], bf16_quant_v["reconstructed"], bf16_model)
    bf16_v_only_decode = attend(bf16_decode["Q"], bf16_decode["K_cache"], bf16_quant_v["reconstructed"], bf16_model)

    output = {
        "scope": {
            "architecture": "one layer, one attention head, dimension 2, vocabulary 3",
            "omitted": ["position encoding", "MLP", "residual", "normalization", "bias", "EOS"],
            "not_claimed": "This arithmetic toy is not a trained Chinese language model or an exact BF16 GPU execution.",
            "reference_arithmetic": "Python binary64; decimal display is rounded separately",
            "int4_note": "fixed illustrative scale 0.3, not an optimal or calibrated quantizer; includes the new token's K/V",
        },
        "initial_model": make_model(initial_w),
        "training": {
            "before": train, "learning_rate": learning_rate,
            "initial_w": initial_w, "updated_w": updated_w,
            "finite_difference_gradient": finite_difference,
            "after": after_train,
        },
        "checkpoint": checkpoint,
        "reference_without_BF16_weight_export": {
            "note": "Secondary comparison only: this branch keeps the unrounded trained weight. The article's inference mainline is deployed_bf16 below.",
            "prefill": prefill, "decode": decode,
            "generated_ids": [first_id, decode["selected_id"]],
            "generated_tokens": [VOCAB[first_id], decode["selected_token"]],
            "int4": {"K": k_quant, "V": v_quant,
                     "V_only_attention": v_only, "KV_attention": kv_quant},
        },
        "cache_storage_example": {
            "BF16_prefill_payload_bytes": 16,
            "BF16_decode_payload_bytes": 24,
            "INT4_decode_payload_bytes": 6,
            "two_FP32_global_scales_bytes": 8,
            "INT4_payload_plus_two_FP32_scales_bytes": 14,
            "note": "No alignment, layout, allocation, or runtime overhead is included. Tiny groups make metadata proportionally large.",
        },
        "BF16_weight_export": {
            "parameter": "Wout[1][2]", "before_rounding": updated_w,
            "BF16": bf16_w,
            "weight_rounding_error": bf16_w["value"] - updated_w,
            "prefill": bf16_prefill, "decode": bf16_decode,
            "note": "Only this weight is rounded to BF16; all arithmetic remains binary64 reference, not a BF16 kernel simulation.",
        },
        "deployed_bf16": {
            "weight_file": "checkpoint.bin", "metadata_file": "checkpoint.meta.json",
            "metadata": bf16_metadata, "parameter_count": 24,
            "payload_bytes": len(bf16_payload), "payload_hex": bf16_payload.hex(" "),
            "loaded_model": bf16_model,
            "changed_weight_byte_offset": 46,
            "changed_weight_bytes_hex": bf16_payload[46:48].hex(" "),
            "prefill": bf16_prefill, "decode": bf16_decode,
            "K_int4": bf16_quant_k, "V_int4": bf16_quant_v,
            "V_only_quantized_decode": bf16_v_only_decode,
            "KV_quantized_decode": bf16_quant_decode,
            "note": "All weights are truly serialized as BF16 and reloaded. Operations/softmax/accumulation use binary64 reference arithmetic, not a GPU BF16 kernel simulation.",
        },
        "QAT_demo": qat_example(bf16_w["value"]),
    }
    result_path = ROOT / "toy_results.json"
    result_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "inference_branch": "deployed_bf16: serialized BF16 weights reloaded, then binary64 reference arithmetic; matches the article",
        "training_gradient": train["gradient"], "new_w": updated_w,
        "loss_before": train["mean_loss"], "loss_after": after_train["mean_loss"],
        "prefill_h": bf16_prefill["attention_output"], "prefill_logits": bf16_prefill["logits"],
        "prefill_probabilities": bf16_prefill["token_probabilities"],
        "decode_attention": bf16_decode["attention_probabilities"],
        "decode_h": bf16_decode["attention_output"], "decode_logits": bf16_decode["logits"],
        "decode_probabilities": bf16_decode["token_probabilities"],
        "quant_decode_attention": bf16_quant_decode["attention_probabilities"],
        "quant_decode_h": bf16_quant_decode["attention_output"],
        "quant_decode_probabilities": bf16_quant_decode["token_probabilities"],
        "BF16_weight": bf16_w,
        "generated": [bf16_prefill["selected_token"], bf16_decode["selected_token"]],
        "validation": "finite-difference gradient, loss reduction, BF16 file reload, cached/full-prefix equivalence, signed INT4 byte round-trip, rounding ties, QAT state and stable repeated decode passed",
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
