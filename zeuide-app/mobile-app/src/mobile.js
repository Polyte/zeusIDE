const form = document.querySelector('#connect-form');
const input = document.querySelector('#server-url');
const error = document.querySelector('#error');
const saved = localStorage.getItem('zeuide.serverUrl');
if (saved) input.value = saved;

form.addEventListener('submit', event => {
  event.preventDefault();
  error.hidden = true;
  let url;
  try {
    url = new URL(input.value.trim());
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) throw new Error('Enter a valid HTTP or HTTPS server address.');
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('For a phone or tablet, use an HTTPS server address.');
    }
  } catch (cause) {
    error.textContent = cause instanceof Error ? cause.message : 'Enter a valid server address.';
    error.hidden = false;
    return;
  }
  localStorage.setItem('zeuide.serverUrl', url.toString().replace(/\/$/, ''));
  window.location.assign(url.toString());
});
