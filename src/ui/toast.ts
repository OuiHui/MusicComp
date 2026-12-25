export function showToast(msg: string, isError = false): void {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const el = document.createElement('div');
  el.className = isError
    ? 'bg-[#CF4627] text-[#FCFBF7] border border-[#962E16] font-mono-tech text-[11px] px-3 py-1.5 rounded-[2px] shadow-sm'
    : 'bg-[#18191B] text-[#E8E4DA] border border-[#0E0F10] font-mono-tech text-[11px] px-3 py-1.5 rounded-[2px] shadow-sm';
  el.textContent = msg;
  container.appendChild(el);

  window.setTimeout(() => el.remove(), 2400);
}
