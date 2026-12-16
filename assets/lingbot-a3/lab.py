"""微型实验：检查切分后是否等价。只使用 Python 标准库，无需 NPU 或模型。"""
from math import cos, exp, sin
from statistics import mean
from pathlib import Path
import csv


def attention(query, keys, values):
    scores = [query * k for k in keys]
    p = [exp(s - max(scores)) for s in scores]
    return sum(a*b for a,b in zip(p, values)) / sum(p)


def split_attention(n, leak=False):
    """教学用 4 头、头维度 1。两芯使用同一组已投影的 Q/K/V。"""
    n_local = (n + 1) // 2
    # 每个元素是一个 token 的 4 个头，每个头包含一组三元组。
    data = [[(sin(i+j), cos(i-j), sin(i+3*j)) for j in range(4)]
            for i in range(n)]
    rows = [data[:n_local], data[n_local:]]
    weight, bias = [0.3, -0.5, 0.7, 0.9], 0.125
    # 基准：按行切 Q，计算时每个头都能看到全部 K、V。
    full = []
    for local in rows:
        for token in local:
            y = bias
            for j in range(4):
                keys = [t[j][1] for shard in rows for t in shard]
                vals = [t[j][2] for shard in rows for t in shard]
                y += weight[j]*attention(token[j][0], keys, vals)
            full.append(y)
    # 对照：每芯负责两头，先按芯片交换半头，再还原每个 token 的投影。
    if n % 2:
        rows[1].append([(0.,0.,0.)]*4)
    part = [[0.0]*n for _ in range(2)]
    for rank in range(2):
        for head in (2*rank, 2*rank+1):
            mail = [t[head] for shard in rows for t in shard]
            q,k,v = zip(*(mail if leak else mail[:n]))
            for i in range(n):
                part[rank][i] += weight[head]*attention(q[i], k, v)
    joined = [a+b+bias for a,b in zip(*part)]
    return max(abs(x-y) for x,y in zip(full, joined))

def check_experts():
    # 教学用标量专家、固定的 Top-8。共享分支只在归还后加一次。
    table = [(e+1)/128 for e in range(128)]
    banks = [table[0::2], table[1::2]]
    picks = [2, 5, 8, 11, 23, 36, 37, 77]
    prob = [p/36 for p in range(1, 9)]
    token, shared = 1.2, 0.19
    parts = [0., 0.]
    for e,p in zip(picks,prob):
        rank, slot = e % 2, e // 2
        wire = rank*64 + slot
        print(f"expert={e:2}  rank={rank}  slot={slot:2}  wire={wire:3}")
        parts[rank] += p * token * banks[rank][slot]
    ref = sum(p * token * table[e] for e,p in zip(picks,prob)) + shared
    return abs(ref - (sum(parts) + shared))


def compare():
    with Path(__file__).with_name("timings.csv").open(encoding="utf8", newline="") as f:
        rows = list(csv.DictReader(f))
    expected = [(f"example_{i}", str(j)) for i in range(1,4) for j in range(1,6)]
    if [(r["case"], r["run"]) for r in rows] != expected:
        raise ValueError("Expected 3 cases x 5 runs")
    used = [r for r in rows if int(r["run"]) >= 3]
    def avg(col): return mean(float(r[col]) for r in used)
    x,y = avg('sp2_s'),avg('v1_s')
    print(f"HTTP: {x:.6f} -> {y:.6f} s ; {x/y:.3f}x ; -{100*(x-y)/x:.2f}%")
    print(f"Old step 1 to 8 marker span: {avg('span_s'):.6f} s")
    print(f"VAE + tail: {avg('vae_s') + avg('tail_s'):.6f} s")


if __name__ == "__main__":
    compare()
    for n in [5,6]:
        good = split_attention(n)
        bad = split_attention(n, leak=True)
        print(f"n={n}   trim={good:.3g}   keep_padding={bad:.3g}")
        if good >= 1e-10 or (n%2 and bad < 1e-5) or (not n%2 and bad >= 1e-10):
            raise ArithmeticError("Unexpected attention result")
    err = check_experts()
    print(f"EP2 error: {err:.3g}")
    if err > 1e-10:
        raise ArithmeticError("Expert mismatch")
