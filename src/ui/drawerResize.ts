const HEIGHT_KEY = 'cadencelab_drawer_height_v1';
const COLLAPSED_KEY = 'cadencelab_drawer_collapsed_v1';
const DEFAULT_HEIGHT = 308;
const MIN_HEIGHT = 136;
const COLLAPSED_HEIGHT = 48;

function getMaxHeight(): number {
  return Math.max(260, window.innerHeight - 190);
}

function clampHeight(px: number): number {
  return Math.round(Math.max(MIN_HEIGHT, Math.min(getMaxHeight(), px)));
}

function readSavedHeight(): number {
  try {
    const raw = Number(localStorage.getItem(HEIGHT_KEY));
    if (Number.isFinite(raw) && raw >= MIN_HEIGHT) return clampHeight(raw);
  } catch {
    // ignore storage errors
  }
  return DEFAULT_HEIGHT;
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function bindBottomDrawerResize(): void {
  const drawer = document.getElementById('bottom-drawer');
  const resizer = document.getElementById('drawer-resizer');
  const collapseBtn = document.getElementById('btn-drawer-collapse');
  const sizeUpBtn = document.getElementById('btn-drawer-up');
  const sizeDownBtn = document.getElementById('btn-drawer-down');
  if (!drawer || !resizer) return;

  let expandedHeight = readSavedHeight();
  let isCollapsed = readCollapsed();

  const applyHeight = () => {
    if (isCollapsed) {
      drawer.style.height = `${COLLAPSED_HEIGHT}px`;
      drawer.classList.add('drawer-collapsed');
      if (collapseBtn) {
        collapseBtn.textContent = '▴';
        collapseBtn.title = 'Expand drum / piano roll panel';
      }
    } else {
      expandedHeight = clampHeight(expandedHeight);
      drawer.style.height = `${expandedHeight}px`;
      drawer.classList.remove('drawer-collapsed');
      if (collapseBtn) {
        collapseBtn.textContent = '▾';
        collapseBtn.title = 'Collapse drum / piano roll panel';
      }
    }
  };

  const persist = () => {
    try {
      localStorage.setItem(HEIGHT_KEY, String(expandedHeight));
      localStorage.setItem(COLLAPSED_KEY, isCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  applyHeight();

  collapseBtn?.addEventListener('click', () => {
    isCollapsed = !isCollapsed;
    applyHeight();
    persist();
  });

  sizeUpBtn?.addEventListener('click', () => {
    isCollapsed = false;
    expandedHeight = clampHeight(expandedHeight + 60);
    applyHeight();
    persist();
  });

  sizeDownBtn?.addEventListener('click', () => {
    if (isCollapsed) return;
    if (expandedHeight <= MIN_HEIGHT + 24) {
      isCollapsed = true;
    } else {
      expandedHeight = clampHeight(expandedHeight - 60);
    }
    applyHeight();
    persist();
  });

  resizer.addEventListener('dblclick', () => {
    isCollapsed = false;
    expandedHeight = DEFAULT_HEIGHT;
    applyHeight();
    persist();
  });

  let startY = 0;
  let startH = expandedHeight;
  let dragging = false;

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const delta = startY - e.clientY; // dragging up increases drawer height
    const next = startH + delta;
    if (next < 92) {
      isCollapsed = true;
    } else {
      isCollapsed = false;
      expandedHeight = clampHeight(next);
    }
    applyHeight();
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('is-dragging');
    document.body.classList.remove('cursor-row-resize');
    if (resizer.hasPointerCapture(e.pointerId)) {
      resizer.releasePointerCapture(e.pointerId);
    }
    persist();
  };

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    startY = e.clientY;
    startH = isCollapsed ? COLLAPSED_HEIGHT : drawer.getBoundingClientRect().height;
    resizer.classList.add('is-dragging');
    document.body.classList.add('cursor-row-resize');
    resizer.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  resizer.addEventListener('pointermove', onPointerMove);
  resizer.addEventListener('pointerup', onPointerUp);
  resizer.addEventListener('pointercancel', onPointerUp);

  window.addEventListener('resize', () => {
    if (!isCollapsed) applyHeight();
  });
}
