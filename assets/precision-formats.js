(function (scope) {
  "use strict";

  // This laboratory encodes bare finite values. NVFP4/MXFP4 block scales
  // deliberately live outside this module and are explained in the article.
  const FORMATS = Object.freeze({
    fp16: Object.freeze({ name: "FP16", exponentBits: 5, fractionBits: 10, bias: 15, kind: "ieee" }),
    bf16: Object.freeze({ name: "BF16", exponentBits: 8, fractionBits: 7, bias: 127, kind: "ieee" }),
    e4m3: Object.freeze({ name: "FP8 E4M3FN", exponentBits: 4, fractionBits: 3, bias: 7, kind: "e4m3fn" }),
    e5m2: Object.freeze({ name: "FP8 E5M2", exponentBits: 5, fractionBits: 2, bias: 15, kind: "ieee" }),
    e2m1: Object.freeze({ name: "FP4 E2M1", exponentBits: 2, fractionBits: 1, bias: 1, kind: "finite" })
  });
  const cache = new Map();

  function getFormat(key) {
    if (!Object.hasOwn(FORMATS, key)) throw new RangeError("Unknown format: " + key);
    return FORMATS[key];
  }

  function decode(raw, key) {
    const f = getFormat(key);
    const magnitudeBits = f.exponentBits + f.fractionBits;
    const signWeight = 2 ** magnitudeBits;
    if (!Number.isInteger(raw) || raw < 0 || raw >= 2 * signWeight) {
      throw new RangeError("Raw encoding is outside the selected format");
    }
    const negative = raw >= signWeight;
    const magnitude = raw % signWeight;
    const divisor = 2 ** f.fractionBits;
    const exponent = Math.floor(magnitude / divisor);
    const fraction = magnitude % divisor;
    const maxExponent = 2 ** f.exponentBits - 1;
    if (f.kind === "ieee" && exponent === maxExponent) {
      return fraction === 0 ? (negative ? -Infinity : Infinity) : NaN;
    }
    if (f.kind === "e4m3fn" && exponent === maxExponent && fraction === divisor - 1) return NaN;
    const value = exponent === 0
      ? (fraction / divisor) * 2 ** (1 - f.bias)
      : (1 + fraction / divisor) * 2 ** (exponent - f.bias);
    return negative ? -value : value;
  }

  function positiveValues(key) {
    if (!cache.has(key)) {
      const f = getFormat(key);
      const entries = [];
      for (let raw = 0; raw < 2 ** (f.exponentBits + f.fractionBits); raw += 1) {
        const value = decode(raw, key);
        if (Number.isFinite(value)) entries.push({ raw, value });
      }
      cache.set(key, entries);
    }
    return cache.get(key);
  }

  function limits(key) {
    const f = getFormat(key);
    const values = positiveValues(key);
    return {
      max: values[values.length - 1].value,
      minSubnormal: values[1].value,
      minNormal: 2 ** (1 - f.bias)
    };
  }

  function encode(value, key) {
    const f = getFormat(key);
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TypeError("Input must be a finite number");
    }
    const values = positiveValues(key);
    const magnitude = Math.abs(value);
    const negative = value < 0 || Object.is(value, -0);
    const last = values[values.length - 1];
    let selected;
    let saturated = false;
    if (magnitude > last.value) {
      selected = last;
      saturated = true;
    } else {
      let left = 0;
      let right = values.length - 1;
      while (left < right) {
        const middle = Math.floor((left + right) / 2);
        if (values[middle].value < magnitude) left = middle + 1;
        else right = middle;
      }
      const upper = values[left];
      if (left === 0 || upper.value === magnitude) selected = upper;
      else {
        const lower = values[left - 1];
        const lowerDistance = magnitude - lower.value;
        const upperDistance = upper.value - magnitude;
        // At a midpoint, choose an encoding with an even least significant
        // retained bit. This also handles transitions into the next exponent.
        selected = lowerDistance < upperDistance ? lower
          : upperDistance < lowerDistance ? upper
          : (lower.raw % 2 === 0 ? lower : upper);
      }
    }
    const signWeight = 2 ** (f.exponentBits + f.fractionBits);
    const raw = selected.raw + (negative ? signWeight : 0);
    const decoded = decode(raw, key);
    const bits = raw.toString(2).padStart(1 + f.exponentBits + f.fractionBits, "0");
    const exponent = Math.floor(selected.raw / 2 ** f.fractionBits);
    const fraction = selected.raw % 2 ** f.fractionBits;
    return {
      input: value,
      raw,
      value: decoded,
      error: decoded - value,
      saturated,
      category: selected.raw === 0 ? "zero" : exponent === 0 ? "subnormal" : "normal",
      sign: Number(negative),
      exponent,
      fraction,
      actualExponent: exponent === 0 ? 1 - f.bias : exponent - f.bias,
      signBits: bits.slice(0, 1),
      exponentBits: bits.slice(1, 1 + f.exponentBits),
      fractionBits: bits.slice(1 + f.exponentBits),
      bits
    };
  }

  function parseDecimal(text) {
    if (typeof text !== "string" || !text.trim()) return { error: "请输入一个有限十进制数；留空不等于 0。" };
    const trimmed = text.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
      return { error: "请输入十进制数，例如 13.25、-5 或 1e-8；此实验不接收 NaN 和无穷。" };
    }
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return { error: "数值超出浏览器的有限数范围，请缩小输入。" };
    const mantissa = trimmed.split(/e/i)[0];
    if (value === 0 && /[1-9]/.test(mantissa)) return { error: "数值小到浏览器已将它读成 0；请改用可由双精度表示的输入。" };
    return { value };
  }

  function numberText(value) {
    return Object.is(value, -0) ? "−0" : String(value);
  }

  function mount(root) {
    if (!root || root.dataset.precisionReady) return;
    root.dataset.precisionReady = "true";
    root.classList.add("precision-lab");
    root.innerHTML = `
      <div class="pf-controls">
        <label for="pf-input">十进制输入<input id="pf-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="13.25" aria-describedby="pf-input-help"></label>
        <label for="pf-format">目标格式<span class="pf-select-wrap"><select id="pf-format">
          ${Object.entries(FORMATS).map(([key, f]) => `<option value="${key}">${f.name}</option>`).join("")}
        </select><span class="pf-chevron" aria-hidden="true"></span></span></label>
      </div>
      <div class="pf-presets" role="group" aria-label="示例输入">
        <span>试一试</span>${["13.25", "0.1", "-5", "1.001", "0"].map(value => `<button type="button" data-pf-value="${value}">${value}</button>`).join("")}
      </div>
      <p id="pf-input-help" class="pf-note">最近偶数舍入 · 输入先由浏览器解析为双精度数 · 只展示裸值，不含块缩放</p>
      <p id="pf-alert" class="pf-alert" role="alert" hidden></p>
      <div id="pf-output">
        <div id="pf-bits" class="pf-bits" role="img"></div>
        <p id="pf-equation" class="pf-equation"></p>
        <dl class="pf-results">
          <div><dt>还原值</dt><dd id="pf-value"></dd></div>
          <div><dt>误差：还原 − 输入</dt><dd id="pf-error"></dd></div>
        </dl>
        <p id="pf-state" class="pf-state" aria-live="polite"></p>
        <p id="pf-limits" class="pf-note"></p>
      </div>
      <p class="pf-note pf-policy">超出最大有限值时，本实验统一饱和到边界；这是一种教学约定，不代表所有硬件或转换 API 的溢出行为。</p>`;
    const find = id => root.querySelector("#" + id);
    const input = find("pf-input");
    const select = find("pf-format");

    function render() {
      const parsed = parseDecimal(input.value);
      const alert = find("pf-alert");
      alert.hidden = !parsed.error;
      alert.textContent = parsed.error || "";
      find("pf-output").hidden = Boolean(parsed.error);
      input.setAttribute("aria-invalid", parsed.error ? "true" : "false");
      if (parsed.error) return;
      const key = select.value;
      const f = getFormat(key);
      const result = encode(parsed.value, key);
      const range = limits(key);
      const groups = [
        { title: "符号 S", bits: result.signBits, className: "pf-sign" },
        { title: "指数 E", bits: result.exponentBits, className: "pf-exponent" },
        { title: "尾数 M", bits: result.fractionBits, className: "pf-fraction" }
      ];
      const diagram = find("pf-bits");
      diagram.replaceChildren();
      diagram.setAttribute("aria-label", f.name + " 编码：" + groups.map(group => group.title + " " + group.bits).join("，"));
      for (const group of groups) {
        const section = document.createElement("div");
        section.className = "pf-bit-group " + group.className;
        section.style.flexGrow = Math.max(2, group.bits.length);
        const title = document.createElement("span");
        title.className = "pf-bit-title";
        title.textContent = group.title + " · " + group.bits.length + " 位";
        const digits = document.createElement("span");
        digits.className = "pf-bit-digits";
        digits.textContent = group.bits;
        section.append(title, digits);
        diagram.appendChild(section);
      }
      const sign = result.sign ? "−" : "+";
      const leading = result.category === "normal" ? "1" : "0";
      find("pf-equation").textContent = result.category === "zero"
        ? "解码：" + (result.sign ? "负零（符号位为 1）" : "正零（符号位为 0）")
        : "解码：" + sign + "(" + leading + " + " + result.fraction + "/" + 2 ** f.fractionBits + ") × 2^(" + result.actualExponent + ")";
      find("pf-value").textContent = numberText(result.value);
      find("pf-error").textContent = numberText(result.error);
      const category = { normal: "正规数", subnormal: "次正规数", zero: "零" }[result.category];
      const action = result.saturated ? "输入超出裸值范围，已饱和到有限边界。"
        : result.value === parsed.value ? "此输入可精确表示。"
        : result.value === 0 ? "舍入后为零。"
        : "已舍入到最近的可表示值；恰好中点时，选择末位为 0 的编码。";
      find("pf-state").textContent = f.name + " · " + category + "。" + action;
      find("pf-limits").textContent = "有限边界 ±" + range.max + "；最小正规正数 " + range.minNormal + "；最小非零正数 " + range.minSubnormal + "。";
    }
    input.addEventListener("input", render);
    select.addEventListener("change", render);
    root.querySelectorAll("[data-pf-value]").forEach(button => button.addEventListener("click", () => {
      input.value = button.dataset.pfValue;
      render();
    }));
    render();
  }

  const api = Object.freeze({ FORMATS, decode, encode, limits, parseDecimal, mount });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (scope) scope.PrecisionFormats = api;
  if (typeof document !== "undefined") {
    const start = () => mount(document.getElementById("precision-lab"));
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  }
})(typeof window !== "undefined" ? window : null);
