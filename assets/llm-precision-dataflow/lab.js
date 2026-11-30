(function (root) {
  'use strict';
  const weights = Object.freeze([1.3, -0.7, 0.1, 2.4]);
  const activation = Object.freeze([1, 2, -1, 0.5]);
  const fp4Grid = Object.freeze([0, 0.5, 1, 1.5, 2, 3, 4, 6]);

  function roundEven(x) {
    if (!Number.isFinite(x)) throw new RangeError('Only finite input is supported');
    const lo = Math.floor(x);
    const fraction = x - lo;
    if (fraction < 0.5) return lo;
    if (fraction > 0.5) return lo + 1;
    return lo % 2 === 0 ? lo : lo + 1;
  }

  function decode(code, format) {
    if (!Number.isInteger(code) || code < 0 || code > 15) throw new RangeError('Expected a nibble');
    if (format === 'int4') return code >= 8 ? code - 16 : code;
    if (format !== 'fp4') throw new RangeError('Unknown format');
    const magnitude = fp4Grid[code & 7];
    return (code & 8) ? -magnitude : magnitude;
  }

  function quantize(x, scale, format) {
    if (!Number.isFinite(x) || !Number.isFinite(scale) || scale <= 0) throw new RangeError('Invalid value or scale');
    const scaled = x / scale;
    let code, clipped;
    if (format === 'int4') {
      const rounded = roundEven(scaled);
      const units = Math.max(-8, Math.min(7, rounded));
      code = units & 15;
      clipped = scaled < -8 || scaled > 7;
    } else if (format === 'fp4') {
      const magnitude = Math.abs(scaled);
      let index = 0;
      let distance = Infinity;
      fp4Grid.forEach(function (value, i) {
        const candidateDistance = Math.abs(magnitude - value);
        if (candidateDistance < distance || (candidateDistance === distance && i % 2 === 0)) {
          index = i;
          distance = candidateDistance;
        }
      });
      code = index | (scaled < 0 || Object.is(scaled, -0) ? 8 : 0);
      clipped = magnitude > 6;
    } else {
      throw new RangeError('Unknown format');
    }
    const units = decode(code, format);
    return { source: x, scaled: scaled, units: units, code: code,
      bits: code.toString(2).padStart(4, '0'), value: units * scale,
      error: units * scale - x, clipped: clipped };
  }

  function pack(codes) {
    if (codes.length % 2 !== 0) throw new RangeError('Use an even number of nibbles');
    const bytes = [];
    for (let i = 0; i < codes.length; i += 2) {
      if (![codes[i], codes[i + 1]].every(c => Number.isInteger(c) && c >= 0 && c <= 15)) throw new RangeError('Invalid nibble');
      bytes.push(codes[i] | (codes[i + 1] << 4));
    }
    return bytes;
  }

  function calculate(format, scale) {
    const rows = weights.map(x => quantize(x, scale, format));
    const original = weights.reduce((sum, value, i) => sum + value * activation[i], 0);
    const result = rows.reduce((sum, row, i) => sum + row.value * activation[i], 0);
    return { format: format, scale: scale, rows: rows, bytes: pack(rows.map(r => r.code)),
      original: original, result: result, error: result - original,
      products: rows.map((row, i) => row.value * activation[i]) };
  }

  function number(x, signed) {
    if (Object.is(x, -0)) return '−0';
    const clean = Math.abs(x) < 1e-12 ? 0 : Number(x.toFixed(6));
    return (signed && clean > 0 ? '+' : '') + String(clean).replace('-', '−');
  }
  function hex(x) { return '0x' + x.toString(16).toUpperCase().padStart(2, '0'); }

  function rowHTML(row, i, scale) {
    return '<li class="precision-weight">' +
      '<div class="precision-weight-head"><strong>w' + i + '</strong><span class="precision-row-status">' + (row.clipped ? '超出范围，饱和到端点' : '映射到最近刻度') + '</span></div>' +
      '<dl class="precision-stages">' +
      '<div><dt>原始权重 x</dt><dd>' + number(row.source) + '</dd></div>' +
      '<div><dt>除以 scale</dt><dd>' + number(row.scaled) + '</dd></div>' +
      '<div><dt>网格数值 q</dt><dd>' + number(row.units) + '</dd></div>' +
      '<div><dt>保存的 4-bit 码</dt><dd class="precision-code">' + row.bits + '</dd></div>' +
      '<div><dt>重建 q × ' + number(scale) + '</dt><dd class="precision-rebuilt">' + number(row.value) + '</dd></div>' +
      '</dl></li>';
  }

  function bytesHTML(data) {
    return data.bytes.map(function (byte, i) {
      const low = data.rows[2 * i], high = data.rows[2 * i + 1];
      return '<div class="precision-byte"><strong>字节 ' + i + ' <span>' + hex(byte) + '</span></strong>' +
        '<div class="precision-nibbles"><span><small>w' + (2 * i + 1) + ' · 高 4 位</small><b>' + high.bits + '</b></span>' +
        '<span><small>w' + (2 * i) + ' · 低 4 位</small><b>' + low.bits + '</b></span></div></div>';
    }).join('');
  }

  function render(element) {
    const format = element.querySelector('[data-precision-format]').value;
    const scale = Number(element.querySelector('[data-precision-scale]').value);
    const data = calculate(format, scale);
    element.querySelector('[data-precision-quick-result]').textContent = '点积：' + number(data.original) + ' → ' + number(data.result) + '，差值 ' + number(data.error, true) + '。保存的两个字节：' + data.bytes.map(hex).join(' ') + '。';
    element.querySelector('[data-precision-rows]').innerHTML = data.rows.map((row, i) => rowHTML(row, i, scale)).join('');
    element.querySelector('[data-precision-bytes]').innerHTML = bytesHTML(data);
    element.querySelector('[data-precision-scale-value]').textContent = number(scale);
    element.querySelector('[data-precision-result]').textContent = number(data.result);
    element.querySelector('[data-precision-error]').textContent = number(data.error, true);
    element.querySelector('[data-precision-products]').textContent = data.products.map(x => '(' + number(x === 0 ? 0 : x) + ')').join(' + ') + ' = ' + number(data.result);
    const quantized = '[' + data.rows.map(row => number(row.value)).join(', ') + ']';
    element.querySelector('[data-precision-vector]').textContent = quantized;
    const formatDescription = format === 'int4' ? 'INT4 使用 −8 到 7 的整数刻度；负数按 4-bit 补码保存。' : 'FP4 E2M1 的绝对值刻度为 0、0.5、1、1.5、2、3、4、6；最高位为符号位。';
    element.querySelector('[data-precision-format-note]').textContent = formatDescription;
    element.querySelector('[data-precision-observation]').textContent = Math.abs(data.error) < 1e-12 ?
      '这一组激活让各项误差恰好抵消，点积没有变化；四个权重本身仍然可能有误差。换一组激活，结果就可能不同。' :
      '原始点积为 1。当前格式与 scale 改变了权重，随后这一次点积的误差是 ' + number(data.error, true) + '；更高精度累加不能补回已经丢掉的权重信息。';
    element.querySelector('[data-precision-announcement]').textContent = (format === 'int4' ? 'INT4' : 'FP4 E2M1') + '，scale ' + number(scale) + '。重建权重 ' + quantized + '。点积 ' + number(data.result) + '，相对原始点积的绝对差值为 ' + number(Math.abs(data.error)) + '。';
  }

  function init() {
    document.querySelectorAll('[data-precision-lab]').forEach(function (element) {
      if (element.dataset.precisionReady) return;
      element.dataset.precisionReady = 'true';
      element.querySelectorAll('select').forEach(function (control) {
        control.disabled = false;
        control.addEventListener('change', () => render(element));
      });
      render(element);
    });
  }
  const api = Object.freeze({ roundEven: roundEven, quantize: quantize, decode: decode, pack: pack, calculate: calculate, weights: weights, activation: activation });
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    root.PrecisionLab = api;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
