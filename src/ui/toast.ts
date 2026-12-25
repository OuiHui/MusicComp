export function showToast(msg: string, isError = false): void {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const el = document.createElement('div');
  el.className = isError
    ? 'bg-[#E05A3A] text-[#FCFBF7] border border-[#B44126] font-mono-tech text-[11px] px-3 py-1.5 rounded-[2px] shadow-md'
    : 'bg-[#1F2227] text-[#E8E4DA] border border-[#3B3F47] font-mono-tech text-[11px] px-3 py-1.5 rounded-[2px] shadow-md';
  el.textContent = msg;
  container.appendChild(el);

  window.setTimeout(() => el.remove(), 2400);
}
