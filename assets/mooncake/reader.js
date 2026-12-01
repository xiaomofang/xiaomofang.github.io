(() => {
  'use strict';
  const seriesMenu = document.querySelector('.pm-rail details');
  if (seriesMenu && window.matchMedia('(max-width: 900px)').matches) {
    seriesMenu.open = false;
  }

  // A native dialog keeps keyboard focus and Escape behavior predictable.
  const figures = document.querySelectorAll('figure.mc-diagram');
  if (figures.length && typeof HTMLDialogElement !== 'undefined') {
    const dialog = document.createElement('dialog');
    dialog.className = 'mc-figure-dialog';
    dialog.id = 'mc-figure-dialog';
    dialog.setAttribute('aria-labelledby', 'mc-figure-title');
    dialog.innerHTML = '<div class="mc-figure-toolbar"><p id="mc-figure-title">图示</p><button type="button" class="mc-figure-close">关闭大图</button></div><div class="mc-diagram mc-figure-view"></div><p class="mc-figure-caption"></p>';
    document.body.append(dialog);
    const view = dialog.querySelector('.mc-figure-view');
    const close = dialog.querySelector('.mc-figure-close');
    let opener = null;
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      view.replaceChildren();
      if (opener) opener.focus({ preventScroll: true });
    });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    figures.forEach((figure, index) => {
      const svg = figure.querySelector('svg');
      if (!svg) return;
      const action = document.createElement('div');
      action.className = 'mc-figure-actions';
      action.setAttribute('data-reading-ui', '');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '放大查看';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', dialog.id);
      button.setAttribute('aria-label', `放大查看：${svg.getAttribute('aria-label') || '图示'}`);
      action.append(button);
      figure.prepend(action);
      button.addEventListener('click', () => {
        const clone = svg.cloneNode(true);
        // Rebase marker references so two copies never share document IDs.
        const ids = new Map();
        clone.querySelectorAll('[id]').forEach(element => {
          const before = element.id;
          const after = `mc-large-${index}-${before}`;
          ids.set(before, after);
          element.id = after;
        });
        clone.querySelectorAll('*').forEach(element => {
          for (const attribute of [...element.attributes]) {
            let value = attribute.value;
            ids.forEach((after, before) => {
              value = value.split(`url(#${before})`).join(`url(#${after})`);
              if (value === `#${before}`) value = `#${after}`;
            });
            if (value !== attribute.value) element.setAttribute(attribute.name, value);
          }
        });
        view.replaceChildren(clone);
        dialog.querySelector('#mc-figure-title').textContent = svg.querySelector('.mc-fig-title')?.textContent || '图示';
        dialog.querySelector('.mc-figure-caption').textContent = figure.querySelector('figcaption')?.textContent || '';
        opener = button;
        dialog.showModal();
        close.focus();
      });
    });
  }

  const tokens = document.getElementById('mc-tokens');
  const bandwidth = document.getElementById('mc-bandwidth');
  if (!tokens || !bandwidth) return;
  function update() {
    const n = Number(tokens.value);
    const bw = Number(bandwidth.value);
    const sizeGiB = 2 * 32 * n * 8 * 128 * 2 / (1024 ** 3);
    const ms = sizeGiB / bw * 1000;
    document.getElementById('mc-tokens-value').textContent = String(n);
    document.getElementById('mc-bandwidth-value').textContent = String(bw);
    document.getElementById('mc-size').textContent = `${sizeGiB.toFixed(3)} GiB`;
    document.getElementById('mc-time').textContent = `${ms.toFixed(1)} ms`;
    document.getElementById('mc-two-time').textContent = `${(2 * ms).toFixed(1)} ms`;
  }
  tokens.addEventListener('input', update);
  bandwidth.addEventListener('input', update);
  update();
})();
