const GUIDE_STORAGE_KEY = 'cadencelab_guide_v1';

export type GuideStep = 'play' | 'mood' | 'edit';

interface GuidePrefs {
  dismissed: boolean;
  done: Record<GuideStep, boolean>;
}

let prefs: GuidePrefs = {
  dismissed: false,
  done: { play: false, mood: false, edit: false },
};

function loadGuidePrefs(): void {
  try {
    const raw = localStorage.getItem(GUIDE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<GuidePrefs>;
    prefs = {
      dismissed: Boolean(parsed.dismissed),
      done: {
        play: Boolean(parsed.done?.play),
        mood: Boolean(parsed.done?.mood),
        edit: Boolean(parsed.done?.edit),
      },
    };
  } catch {
    // Ignore storage issues
  }
}

function saveGuidePrefs(): void {
  try {
    localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage issues
  }
}

function spotlightElement(el: HTMLElement | null): void {
  if (!el) return;
  el.classList.remove('guide-spotlight');
  void el.offsetWidth;
  el.classList.add('guide-spotlight');
  window.setTimeout(() => el.classList.remove('guide-spotlight'), 1800);
}

export function renderQuickStart(): void {
  const banner = document.getElementById('welcome-banner');
  if (!banner) return;
  banner.classList.toggle('hidden', prefs.dismissed);

  (['play', 'mood', 'edit'] as GuideStep[]).forEach((step) => {
    const btn = document.getElementById(`qs-${step}`);
    if (!btn) return;
    const isDone = prefs.done[step];
    btn.classList.toggle('is-done', isDone);
    const num = btn.querySelector('.qs-num');
    if (num) num.textContent = isDone ? '✓' : step === 'play' ? '1' : step === 'mood' ? '2' : '3';
  });
}

export function markGuideStep(step: GuideStep): void {
  if (prefs.done[step]) return;
  prefs.done[step] = true;
  saveGuidePrefs();
  renderQuickStart();
}

export function showQuickStartBar(): void {
  prefs.dismissed = false;
  saveGuidePrefs();
  renderQuickStart();
}

export function openHelpModal(): void {
  document.getElementById('help-modal')?.classList.remove('hidden');
}

export function closeHelpModal(): void {
  document.getElementById('help-modal')?.classList.add('hidden');
}

export function isHelpModalOpen(): boolean {
  const el = document.getElementById('help-modal');
  return Boolean(el && !el.classList.contains('hidden'));
}

export function openTemplatesModal(): void {
  document.getElementById('templates-modal')?.classList.remove('hidden');
}

export function closeTemplatesModal(): void {
  document.getElementById('templates-modal')?.classList.add('hidden');
}

export function isTemplatesModalOpen(): boolean {
  const el = document.getElementById('templates-modal');
  return Boolean(el && !el.classList.contains('hidden'));
}

export function bindGuideUI(callbacks: { onPlayToggle: () => void; onResetStarter: () => void }): void {
  loadGuidePrefs();
  renderQuickStart();

  document.getElementById('btn-dismiss-welcome')?.addEventListener('click', () => {
    prefs.dismissed = true;
    saveGuidePrefs();
    renderQuickStart();
  });

  document.getElementById('qs-play')?.addEventListener('click', () => {
    callbacks.onPlayToggle();
    spotlightElement(document.getElementById('btn-play'));
  });

  document.getElementById('qs-mood')?.addEventListener('click', () => {
    openTemplatesModal();
  });

  document.getElementById('btn-close-templates')?.addEventListener('click', closeTemplatesModal);
  document.getElementById('templates-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeTemplatesModal();
  });

  document.getElementById('qs-edit')?.addEventListener('click', () => {
    spotlightElement(document.getElementById('panel-grid')?.classList.contains('hidden')
      ? document.getElementById('panel-pr')
      : document.getElementById('panel-grid'));
  });

  // Help Modal controls
  document.getElementById('btn-help')?.addEventListener('click', openHelpModal);
  document.getElementById('btn-close-help')?.addEventListener('click', closeHelpModal);
  document.getElementById('btn-help-done')?.addEventListener('click', closeHelpModal);
  document.getElementById('help-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeHelpModal();
  });
  document.getElementById('btn-show-quickstart')?.addEventListener('click', () => {
    showQuickStartBar();
    closeHelpModal();
  });
  document.getElementById('btn-help-reset-song')?.addEventListener('click', () => {
    closeHelpModal();
    openTemplatesModal();
  });
}
