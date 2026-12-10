'use strict';

// Reusable copy / clear / confirmation behaviour for the BriefReady dashboard.
// Bundled as a small global module so the static app needs no build step.
(function () {
  const registry = new Map();
  let nextKey = 1;

  const ICON_COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
  const ICON_CLEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function register(text, label) {
    const key = `copy-${nextKey++}`;
    registry.set(key, { text: String(text ?? ''), label: String(label ?? 'content') });
    return key;
  }

  function copyIcon(key, label) {
    return `<button type="button" class="icon-btn copy-icon" data-copy-key="${escapeHtml(key)}" aria-label="Copy ${escapeHtml(label)}" title="Copy ${escapeHtml(label)}">${ICON_COPY}</button>`;
  }

  function clearIcon(fieldId, label, requireConfirm) {
    return `<button type="button" class="icon-btn clear-icon" data-clear-field="${escapeHtml(fieldId)}" data-clear-label="${escapeHtml(label)}" data-clear-confirm="${requireConfirm ? 'true' : 'false'}" aria-label="Clear ${escapeHtml(label)}" title="Clear ${escapeHtml(label)}">${ICON_CLEAR}</button>`;
  }

  function copyButton(key, label, className) {
    return `<button type="button" class="btn ${className || 'btn-secondary btn-xs'}" data-copy-key="${escapeHtml(key)}" aria-label="Copy ${escapeHtml(label)}" title="Copy ${escapeHtml(label)}">${ICON_COPY}<span>${escapeHtml(label)}</span></button>`;
  }

  function toast(message, kind, action) {
    const region = document.getElementById('br-toast-region');
    if (!region) return;
    const item = document.createElement('div');
    item.className = `toast toast-${kind || 'success'}`;
    const text = document.createElement('span');
    text.textContent = message;
    item.appendChild(text);
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'toast-action';
      button.textContent = action.label;
      button.addEventListener('click', () => {
        action.run();
        item.remove();
      });
      item.appendChild(button);
    }
    region.appendChild(item);
    while (region.children.length > 3) region.firstElementChild.remove();
    window.setTimeout(() => item.remove(), action ? 6000 : 3000);
  }

  async function writeToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // Permission denied or insecure context: try the legacy path below.
      }
    }
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    field.style.pointerEvents = 'none';
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (_) {
      copied = false;
    }
    field.remove();
    return copied;
  }

  async function copyRegistered(button) {
    const key = button.dataset.copyKey;
    const entry = registry.get(key);
    if (!entry) return;
    const buttons = [...document.querySelectorAll(`[data-copy-key="${key}"]`)];
    buttons.forEach((item) => { item.disabled = true; });
    try {
      const copied = await writeToClipboard(entry.text);
      toast(copied ? `Copied ${entry.label}` : 'Clipboard blocked — select the text and copy manually', copied ? 'success' : 'error');
    } finally {
      buttons.forEach((item) => { item.disabled = false; });
    }
  }

  async function copyText(text, label) {
    const key = register(text, label || 'content');
    return copyRegistered({ dataset: { copyKey: key } });
  }

  function confirmAction(options) {
    const dialog = document.getElementById('br-confirm-dialog');
    const title = document.getElementById('br-confirm-title');
    const message = document.getElementById('br-confirm-message');
    const typedWrap = document.getElementById('br-confirm-typed');
    const typedWord = document.getElementById('br-confirm-word');
    const typedInput = document.getElementById('br-confirm-input');
    const accept = document.getElementById('br-confirm-accept');

    title.textContent = options.title || 'Are you sure?';
    message.textContent = options.message || '';
    accept.textContent = options.confirmLabel || 'Confirm';
    accept.className = `btn ${options.danger ? 'btn-danger' : 'btn-primary'}`;

    const required = options.requireText || '';
    typedWrap.hidden = !required;
    typedWord.textContent = required;
    typedInput.value = '';
    accept.disabled = Boolean(required);
    if (required) window.setTimeout(() => typedInput.focus(), 0);

    return new Promise((resolve) => {
      typedInput.oninput = () => {
        accept.disabled = typedInput.value.trim().toLowerCase() !== required.toLowerCase();
      };
      typedInput.onkeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (!accept.disabled) dialog.close('confirm');
        }
      };
      dialog.onclose = () => {
        typedInput.oninput = null;
        typedInput.onkeydown = null;
        dialog.onclose = null;
        resolve(dialog.returnValue === 'confirm');
      };
      dialog.showModal();
    });
  }

  async function clearField(fieldId, label, requireConfirm) {
    const field = document.getElementById(fieldId);
    if (!field) return;
    const previous = field.value;
    if (!previous.trim()) {
      toast(`Nothing to clear in ${label}`, 'info');
      return;
    }

    if (requireConfirm) {
      const approved = await confirmAction({
        title: `Clear ${label}?`,
        message: `Only the ${label} text box will be cleared. Your analysis, saved answers and conversation history stay intact. You can undo this right after clearing.`,
        confirmLabel: 'Clear input',
        danger: false
      });
      if (!approved) return;
    }

    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    toast(`${label[0].toUpperCase()}${label.slice(1)} cleared`, 'success', {
      label: 'Undo',
      run: () => {
        field.value = previous;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.focus();
      }
    });
  }

  document.addEventListener('click', (event) => {
    const copyButtonEl = event.target.closest('[data-copy-key]');
    if (copyButtonEl) {
      event.preventDefault();
      void copyRegistered(copyButtonEl);
      return;
    }
    const clearButton = event.target.closest('[data-clear-field]');
    if (clearButton) {
      event.preventDefault();
      void clearField(
        clearButton.dataset.clearField,
        clearButton.dataset.clearLabel || 'input',
        clearButton.dataset.clearConfirm === 'true'
      );
    }
  });

  window.BriefReadyUI = {
    register,
    copyIcon,
    copyButton,
    clearIcon,
    copyText,
    clearField,
    confirmAction,
    toast
  };
})();
