// The mock's working ring, reused without percentages or a minimum display time.
export function loadingRing() {
  return '<div class="dlg-ring" aria-hidden="true"><svg viewBox="0 0 84 84" width="84" height="84"><circle class="dlg-ring__track" cx="42" cy="42" r="34"/><circle class="dlg-ring__arc" cx="42" cy="42" r="34"/></svg></div>';
}

// Disabled/retry policy stays with the caller: clearing motion must not enable a stale action.
export function setRequestBusy(control, busy) {
  control.classList.toggle('is-loading', busy);
  control.setAttribute('aria-busy', String(busy));
}
