/**
 * Custom animated dropdown enhancement for all <select> elements.
 * Preserves the underlying <select> in the DOM so existing IDs, selectors,
 * .value reads/writes, MutationObservers, and change listeners work seamlessly.
 */

interface SelectContext {
  select: HTMLSelectElement;
  wrap: HTMLDivElement;
  trigger: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  menu: HTMLDivElement | null;
  searchInput: HTMLInputElement | null;
  searchClearBtn: HTMLButtonElement | null;
  searchQuery: string;
  listId: string;
  menuWidthPx: number | null;
  closeTimer: number | null;
  optionButtons: HTMLButtonElement[];
  activeIndex: number;
  isOpen: boolean;
  sync: () => void;
}

const LAYOUT_CLASS_PATTERNS = [
  /^hidden$/,
  /^w-full$/,
  /^w-\[.+\]$/,
  /^min-w-/,
  /^max-w-/,
  /^flex-1$/,
  /^shrink-0$/,
  /^col-span-/,
  /^row-span-/,
];

const SELECT_VALUE_DESC =
  typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
    : undefined;
const SELECT_INDEX_DESC =
  typeof HTMLSelectElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')
    : undefined;

const enhancedSelects = new WeakMap<HTMLSelectElement, SelectContext>();
let openContext: SelectContext | null = null;
let typeaheadBuffer = '';
let typeaheadTimer: number | null = null;
let menuIdCounter = 0;
let initialized = false;

const CHEVRON_SVG = `<svg class="cs-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.25 6.25L8 10l3.75-3.75" /></svg>`;
const CHECK_SVG = `<svg class="cs-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5L6.5 11.5L12.5 4.75" /></svg>`;
const SEARCH_SVG = `<svg class="cs-search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L13.75 13.75" /></svg>`;

function isSearchableSelect(select: HTMLSelectElement): boolean {
  return select.dataset.csSearch === 'true';
}

export function matchesOptionQuery(optionText: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return optionText.toLowerCase().includes(q);
}

function appendHighlightedText(el: HTMLElement, text: string, query: string): void {
  const q = query.trim().toLowerCase();
  if (!q) {
    el.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx < 0) {
    el.textContent = text;
    return;
  }
  if (idx > 0) el.appendChild(document.createTextNode(text.slice(0, idx)));
  const mark = document.createElement('mark');
  mark.className = 'cs-match';
  mark.textContent = text.slice(idx, idx + q.length);
  el.appendChild(mark);
  if (idx + q.length < text.length) {
    el.appendChild(document.createTextNode(text.slice(idx + q.length)));
  }
}

function isLayoutClass(cls: string): boolean {
  return LAYOUT_CLASS_PATTERNS.some((re) => re.test(cls));
}

function splitClasses(className: string): { wrapClasses: string[]; triggerClasses: string[] } {
  const tokens = className.split(/\s+/).filter(Boolean);
  const wrapClasses: string[] = ['cs-wrap'];
  const triggerClasses: string[] = ['cs-trigger'];
  let needsFullWidth = false;

  for (const tok of tokens) {
    if (isLayoutClass(tok)) {
      wrapClasses.push(tok);
      if (tok === 'flex-1' || tok === 'w-full' || tok.startsWith('w-[')) {
        needsFullWidth = true;
      }
    } else {
      triggerClasses.push(tok);
      if (tok === 'lane-inst-select') {
        needsFullWidth = true;
      }
    }
  }

  if (needsFullWidth && !wrapClasses.includes('w-full') && !wrapClasses.some((c) => c.startsWith('w-['))) {
    if (wrapClasses.includes('flex-1')) wrapClasses.push('min-w-0');
    else wrapClasses.push('w-full');
  }

  return { wrapClasses, triggerClasses };
}

function getSelectedOption(select: HTMLSelectElement): HTMLOptionElement | null {
  const idx = select.selectedIndex;
  if (idx >= 0 && idx < select.options.length) return select.options[idx];
  return select.options[0] ?? null;
}

function syncContext(ctx: SelectContext): void {
  const { select, wrap, trigger, labelEl } = ctx;
  const { wrapClasses, triggerClasses } = splitClasses(select.className.replace(/\bcs-native-select\b/g, ''));

  const isOpen = ctx.isOpen;
  wrap.className = `${wrapClasses.join(' ')}${isOpen ? ' is-open' : ''}${select.disabled ? ' is-disabled' : ''}`;
  trigger.className = triggerClasses.join(' ');
  trigger.disabled = select.disabled;
  trigger.title = select.title;

  const ariaLabel = select.getAttribute('aria-label');
  if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);
  else trigger.removeAttribute('aria-label');

  const selected = getSelectedOption(select);
  const text = selected?.textContent?.trim() ?? '';
  labelEl.textContent = text;
  trigger.classList.toggle('is-placeholder', !selected || selected.value === '');

  if (ctx.isOpen && ctx.menu) {
    renderMenuItems(ctx);
    positionMenu(ctx, true);
  }
}

function setActiveOption(ctx: SelectContext, idx: number, scrollIntoView = true): void {
  const { optionButtons } = ctx;
  if (!optionButtons.length || idx < 0) {
    optionButtons.forEach((btn) => btn.classList.remove('is-active'));
    ctx.activeIndex = -1;
    ctx.searchInput?.removeAttribute('aria-activedescendant');
    return;
  }
  const clamped = ((idx % optionButtons.length) + optionButtons.length) % optionButtons.length;
  optionButtons.forEach((btn, i) => btn.classList.toggle('is-active', i === clamped));
  ctx.activeIndex = clamped;
  const activeBtn = optionButtons[clamped];
  if (ctx.searchInput && activeBtn?.id) {
    ctx.searchInput.setAttribute('aria-activedescendant', activeBtn.id);
  }
  if (scrollIntoView) {
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }
}

function findEnabledIndex(buttons: HTMLButtonElement[], start: number, step: 1 | -1): number {
  if (!buttons.length) return -1;
  for (let i = 0; i < buttons.length; i++) {
    const idx = ((start + i * step) % buttons.length + buttons.length) % buttons.length;
    if (!buttons[idx].disabled) return idx;
  }
  return -1;
}

function commitOption(ctx: SelectContext, optValue: string): void {
  const prev = ctx.select.value;
  ctx.select.value = optValue;
  closeSelect(ctx, true);
  if (ctx.select.value !== prev) {
    ctx.select.dispatchEvent(new Event('input', { bubbles: true }));
    ctx.select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function renderMenuItems(ctx: SelectContext): void {
  if (!ctx.menu) return;
  const list = ctx.menu.querySelector('.cs-menu-list') as HTMLDivElement;
  list.innerHTML = '';
  ctx.optionButtons = [];

  const curVal = ctx.select.value;
  const query = ctx.searchQuery;
  const isFiltering = query.trim().length > 0;
  let selectedBtnIdx = -1;

  if (ctx.searchClearBtn) {
    ctx.searchClearBtn.classList.toggle('hidden', query.length === 0);
  }

  const appendOptionButton = (opt: HTMLOptionElement, indented: boolean) => {
    const labelText = opt.textContent?.trim() ?? '';
    const btnIdx = ctx.optionButtons.length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `${ctx.listId}-opt-${btnIdx}`;
    btn.className = `cs-option${indented ? ' is-grouped' : ''}${opt.value === curVal ? ' is-selected' : ''}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(opt.value === curVal));
    btn.disabled = opt.disabled;
    btn.dataset.value = opt.value;

    const textSpan = document.createElement('span');
    textSpan.className = 'cs-option-label';
    appendHighlightedText(textSpan, labelText, query);
    btn.appendChild(textSpan);

    if (opt.value === curVal) {
      const checkWrap = document.createElement('span');
      checkWrap.className = 'cs-option-check';
      checkWrap.innerHTML = CHECK_SVG;
      btn.appendChild(checkWrap);
      selectedBtnIdx = btnIdx;
    }

    btn.addEventListener('mouseenter', () => {
      if (!btn.disabled) setActiveOption(ctx, btnIdx, false);
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!btn.disabled) commitOption(ctx, opt.value);
    });

    ctx.optionButtons.push(btn);
    list.appendChild(btn);
  };

  let hasGroupBefore = false;
  Array.from(ctx.select.children).forEach((child) => {
    if (child.tagName === 'OPTGROUP') {
      const grp = child as HTMLOptGroupElement;
      const matchingOpts = Array.from(grp.children).filter(
        (opt): opt is HTMLOptionElement =>
          opt.tagName === 'OPTION' && matchesOptionQuery(opt.textContent?.trim() ?? '', query)
      );
      if (!matchingOpts.length) return;
      const lbl = document.createElement('div');
      lbl.className = `cs-group-label${hasGroupBefore ? ' has-divider' : ''}`;
      lbl.textContent = grp.label;
      list.appendChild(lbl);
      hasGroupBefore = true;
      matchingOpts.forEach((opt) => appendOptionButton(opt, true));
    } else if (child.tagName === 'OPTION') {
      const opt = child as HTMLOptionElement;
      if (!matchesOptionQuery(opt.textContent?.trim() ?? '', query)) return;
      appendOptionButton(opt, false);
      hasGroupBefore = true;
    }
  });

  if (!ctx.optionButtons.length) {
    const empty = document.createElement('div');
    empty.className = 'cs-empty';
    empty.textContent = ctx.select.dataset.csEmpty || 'No matches';
    list.appendChild(empty);
    setActiveOption(ctx, -1, false);
    return;
  }

  if (isFiltering) {
    const first = findEnabledIndex(ctx.optionButtons, 0, 1);
    setActiveOption(ctx, first, true);
  } else if (selectedBtnIdx >= 0) {
    setActiveOption(ctx, selectedBtnIdx, false);
  } else {
    const first = findEnabledIndex(ctx.optionButtons, 0, 1);
    setActiveOption(ctx, first, false);
  }
}

function positionMenu(ctx: SelectContext, preservePlacement = false): void {
  const { trigger, menu } = ctx;
  if (!menu) return;
  const list = menu.querySelector('.cs-menu-list') as HTMLDivElement;

  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 5;
  const margin = 8;

  const searchable = isSearchableSelect(ctx.select);
  const searchHeaderH = ctx.searchInput ? 40 : 0;
  const baseMinW = Math.max(rect.width, searchable ? 220 : 108);
  const minW = preservePlacement && ctx.menuWidthPx !== null ? Math.max(baseMinW, ctx.menuWidthPx) : baseMinW;
  const maxW = Math.min(vw - margin * 2, Math.max(rect.width + 120, 320));
  menu.style.minWidth = `${Math.round(minW)}px`;
  menu.style.maxWidth = `${Math.round(maxW)}px`;
  list.style.maxHeight = '290px';

  // Measure unscaled natural dimensions
  const naturalHeight = Math.min(menu.scrollHeight, 300 + searchHeaderH);
  const spaceBelow = Math.max(0, vh - rect.bottom - margin);
  const spaceAbove = Math.max(0, rect.top - margin);
  const placeTop = preservePlacement && menu.dataset.placement
    ? menu.dataset.placement === 'top'
    : spaceBelow < Math.min(naturalHeight, 185 + searchHeaderH) && spaceAbove > spaceBelow;

  const availableH = Math.max(100 + searchHeaderH, (placeTop ? spaceAbove : spaceBelow) - gap);
  list.style.maxHeight = `${Math.min(290, Math.floor(availableH - searchHeaderH))}px`;

  const finalH = menu.offsetHeight;
  const finalW = menu.offsetWidth;
  const top = placeTop ? Math.max(margin, rect.top - gap - finalH) : Math.min(vh - margin - finalH, rect.bottom + gap);
  const left = Math.max(margin, Math.min(rect.left, vw - finalW - margin));

  menu.dataset.placement = placeTop ? 'top' : 'bottom';
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function buildSearchHeader(ctx: SelectContext): { wrap: HTMLDivElement; input: HTMLInputElement; clearBtn: HTMLButtonElement } {
  const wrap = document.createElement('div');
  wrap.className = 'cs-search-wrap';
  wrap.innerHTML = SEARCH_SVG;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'cs-search-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', ctx.listId);
  input.setAttribute('aria-label', ctx.select.dataset.csSearchPlaceholder || 'Search options');
  input.placeholder = ctx.select.dataset.csSearchPlaceholder || 'Search…';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'cs-search-clear hidden';
  clearBtn.tabIndex = -1;
  clearBtn.setAttribute('aria-label', 'Clear search');
  clearBtn.textContent = '×';

  wrap.appendChild(input);
  wrap.appendChild(clearBtn);

  input.addEventListener('input', () => {
    ctx.searchQuery = input.value;
    renderMenuItems(ctx);
    positionMenu(ctx, true);
  });

  clearBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  clearBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    input.value = '';
    ctx.searchQuery = '';
    renderMenuItems(ctx);
    positionMenu(ctx, true);
    input.focus({ preventScroll: true });
  });

  wrap.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });

  return { wrap, input, clearBtn };
}

function openSelect(ctx: SelectContext, initialQuery = ''): void {
  if (ctx.select.disabled || !ctx.select.isConnected || ctx.wrap.classList.contains('hidden')) return;

  if (openContext && openContext !== ctx) {
    closeSelect(openContext, false);
  }
  window.dispatchEvent(new CustomEvent('cadence:close-menus', { detail: { source: 'custom-select' } }));

  if (ctx.closeTimer !== null) {
    window.clearTimeout(ctx.closeTimer);
    ctx.closeTimer = null;
  }

  let menu = ctx.menu;
  if (!menu) {
    menu = document.createElement('div');
    menu.className = 'cs-menu';
    menu.setAttribute('role', 'listbox');
    const list = document.createElement('div');
    list.className = 'cs-menu-list';
    list.id = ctx.listId;
    if (isSearchableSelect(ctx.select)) {
      const search = buildSearchHeader(ctx);
      ctx.searchInput = search.input;
      ctx.searchClearBtn = search.clearBtn;
      menu.appendChild(search.wrap);
    }
    menu.appendChild(list);
    ctx.menu = menu;
  }

  ctx.menuWidthPx = null;
  if (ctx.searchInput) {
    ctx.searchQuery = initialQuery;
    ctx.searchInput.value = initialQuery;
    ctx.searchInput.placeholder = ctx.select.dataset.csSearchPlaceholder || 'Search…';
    ctx.searchInput.setAttribute('aria-expanded', 'true');
  } else {
    ctx.searchQuery = '';
  }

  menu.classList.remove('is-open');
  if (!menu.isConnected) document.body.appendChild(menu);

  renderMenuItems(ctx);
  positionMenu(ctx, false);
  ctx.menuWidthPx = Math.round(menu.offsetWidth);

  // Commit initial closed transform/opacity before transitioning open
  void menu.offsetWidth;

  ctx.isOpen = true;
  openContext = ctx;
  ctx.wrap.classList.add('is-open');
  ctx.trigger.setAttribute('aria-expanded', 'true');
  menu.classList.add('is-open');

  if (ctx.searchInput) {
    ctx.searchInput.focus({ preventScroll: true });
    const end = ctx.searchInput.value.length;
    ctx.searchInput.setSelectionRange(end, end);
    const activeBtn = ctx.optionButtons[ctx.activeIndex];
    activeBtn?.scrollIntoView({ block: 'nearest' });
  } else {
    const selectedBtn = menu.querySelector('.cs-option.is-selected') as HTMLElement | null;
    selectedBtn?.scrollIntoView({ block: 'nearest' });
  }
}

export function closeSelect(ctx: SelectContext, restoreFocus = false): void {
  if (!ctx.isOpen && !ctx.menu?.isConnected) return;

  ctx.isOpen = false;
  ctx.searchQuery = '';
  ctx.menuWidthPx = null;
  if (ctx.searchInput) {
    ctx.searchInput.value = '';
    ctx.searchInput.setAttribute('aria-expanded', 'false');
    ctx.searchInput.removeAttribute('aria-activedescendant');
  }
  ctx.searchClearBtn?.classList.add('hidden');
  ctx.wrap.classList.remove('is-open');
  ctx.trigger.setAttribute('aria-expanded', 'false');
  if (openContext === ctx) openContext = null;

  const menu = ctx.menu;
  if (menu) {
    menu.classList.remove('is-open');
    const cleanup = () => {
      if (ctx.closeTimer !== null) {
        window.clearTimeout(ctx.closeTimer);
        ctx.closeTimer = null;
      }
      if (!ctx.isOpen && menu.isConnected) {
        menu.remove();
      }
    };
    menu.addEventListener('transitionend', cleanup, { once: true });
    ctx.closeTimer = window.setTimeout(cleanup, 210);
  }

  if (restoreFocus && ctx.trigger.isConnected) {
    ctx.trigger.focus();
  }
}

export function closeAllCustomSelects(restoreFocus = false): void {
  if (openContext) closeSelect(openContext, restoreFocus);
}

function handleTypeahead(ctx: SelectContext, char: string): void {
  typeaheadBuffer += char.toLowerCase();
  if (typeaheadTimer !== null) window.clearTimeout(typeaheadTimer);
  typeaheadTimer = window.setTimeout(() => {
    typeaheadBuffer = '';
  }, 550);

  if (ctx.isOpen) {
    const start = Math.max(0, ctx.activeIndex);
    for (let i = 0; i < ctx.optionButtons.length; i++) {
      const idx = (start + i) % ctx.optionButtons.length;
      const btn = ctx.optionButtons[idx];
      if (!btn.disabled && (btn.textContent?.trim().toLowerCase().startsWith(typeaheadBuffer))) {
        setActiveOption(ctx, idx, true);
        return;
      }
    }
  } else {
    const opts = Array.from(ctx.select.options);
    const start = Math.max(0, ctx.select.selectedIndex + 1);
    for (let i = 0; i < opts.length; i++) {
      const idx = (start + i) % opts.length;
      const opt = opts[idx];
      if (!opt.disabled && (opt.textContent?.trim().toLowerCase().startsWith(typeaheadBuffer))) {
        commitOption(ctx, opt.value);
        return;
      }
    }
  }
}

function enhanceSelect(select: HTMLSelectElement): void {
  if (enhancedSelects.has(select) || select.dataset.csSkip === 'true') return;

  const wrap = document.createElement('div');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const labelEl = document.createElement('span');
  labelEl.className = 'cs-trigger-label';
  const iconEl = document.createElement('span');
  iconEl.className = 'cs-trigger-icon';
  iconEl.innerHTML = CHEVRON_SVG;

  trigger.appendChild(labelEl);
  trigger.appendChild(iconEl);

  const ctx: SelectContext = {
    select,
    wrap,
    trigger,
    labelEl,
    menu: null,
    searchInput: null,
    searchClearBtn: null,
    searchQuery: '',
    listId: `cs-list-${++menuIdCounter}`,
    menuWidthPx: null,
    closeTimer: null,
    optionButtons: [],
    activeIndex: -1,
    isOpen: false,
    sync: () => syncContext(ctx),
  };

  enhancedSelects.set(select, ctx);

  // Insert wrapper at the select's original position; trigger comes first so <label> clicks activate it.
  select.parentNode?.insertBefore(wrap, select);
  wrap.appendChild(trigger);
  wrap.appendChild(select);

  select.classList.add('cs-native-select');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  if (SELECT_VALUE_DESC?.get && SELECT_VALUE_DESC?.set) {
    Object.defineProperty(select, 'value', {
      configurable: true,
      get() {
        return SELECT_VALUE_DESC.get!.call(this);
      },
      set(v: string) {
        SELECT_VALUE_DESC.set!.call(this, v);
        ctx.sync();
      },
    });
  }

  if (SELECT_INDEX_DESC?.get && SELECT_INDEX_DESC?.set) {
    Object.defineProperty(select, 'selectedIndex', {
      configurable: true,
      get() {
        return SELECT_INDEX_DESC.get!.call(this);
      },
      set(v: number) {
        SELECT_INDEX_DESC.set!.call(this, v);
        ctx.sync();
      },
    });
  }

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (ctx.isOpen) closeSelect(ctx, false);
    else openSelect(ctx);
  });

  trigger.addEventListener('keydown', (e) => {
    if (ctx.isOpen) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      openSelect(ctx);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (isSearchableSelect(ctx.select)) {
        e.preventDefault();
        e.stopPropagation();
        openSelect(ctx, e.key);
      } else {
        e.stopPropagation();
        handleTypeahead(ctx, e.key);
      }
    }
  });

  select.addEventListener('focus', () => {
    trigger.focus();
  });
  select.addEventListener('change', () => ctx.sync());
  select.addEventListener('input', () => ctx.sync());

  const observer = new MutationObserver(() => ctx.sync());
  observer.observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'disabled', 'title', 'aria-label', 'selected', 'label'],
  });

  ctx.sync();
}

function enhanceTree(root: ParentNode): void {
  if (root instanceof HTMLSelectElement) {
    enhanceSelect(root);
    return;
  }
  root.querySelectorAll('select').forEach((sel) => enhanceSelect(sel));
}

export function initCustomSelects(): void {
  if (initialized) return;
  initialized = true;

  enhanceTree(document.body);

  const bodyObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        m.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) enhanceTree(node);
        });
      }
    }
    if (openContext && (!openContext.select.isConnected || openContext.trigger.offsetParent === null)) {
      closeSelect(openContext, false);
    }
  });
  bodyObserver.observe(document.body, { childList: true, subtree: true });

  document.addEventListener('pointerdown', (e) => {
    if (!openContext) return;
    const target = e.target as Node;
    if (!openContext.wrap.contains(target) && !openContext.menu?.contains(target)) {
      closeSelect(openContext, false);
    }
  });

  document.addEventListener(
    'keydown',
    (e) => {
      if (!openContext) return;
      const ctx = openContext;
      const searchFocused = Boolean(ctx.searchInput && document.activeElement === ctx.searchInput);

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSelect(ctx, true);
        return;
      }
      if (e.key === 'Tab') {
        closeSelect(ctx, false);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const next = findEnabledIndex(ctx.optionButtons, ctx.activeIndex + 1, 1);
        setActiveOption(ctx, next, true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const start = ctx.activeIndex < 0 ? ctx.optionButtons.length - 1 : ctx.activeIndex - 1;
        const prev = findEnabledIndex(ctx.optionButtons, start, -1);
        setActiveOption(ctx, prev, true);
        return;
      }
      if (e.key === 'Home') {
        if (searchFocused) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setActiveOption(ctx, findEnabledIndex(ctx.optionButtons, 0, 1), true);
        return;
      }
      if (e.key === 'End') {
        if (searchFocused) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setActiveOption(ctx, findEnabledIndex(ctx.optionButtons, ctx.optionButtons.length - 1, -1), true);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const btn = ctx.optionButtons[ctx.activeIndex];
        if (btn && !btn.disabled && btn.dataset.value !== undefined) {
          commitOption(ctx, btn.dataset.value);
        } else if (!ctx.searchQuery.trim()) {
          closeSelect(ctx, true);
        }
        return;
      }
      if (e.key === ' ') {
        if (searchFocused) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const btn = ctx.optionButtons[ctx.activeIndex];
        if (btn && !btn.disabled && btn.dataset.value !== undefined) {
          commitOption(ctx, btn.dataset.value);
        } else {
          closeSelect(ctx, true);
        }
        return;
      }
      if (searchFocused) {
        e.stopPropagation();
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (ctx.searchInput) {
          e.preventDefault();
          e.stopPropagation();
          ctx.searchInput.focus({ preventScroll: true });
          ctx.searchInput.value += e.key;
          ctx.searchQuery = ctx.searchInput.value;
          renderMenuItems(ctx);
          positionMenu(ctx, true);
        } else {
          e.stopPropagation();
          handleTypeahead(ctx, e.key);
        }
      }
    },
    true
  );

  window.addEventListener('resize', () => {
    if (openContext) positionMenu(openContext);
  });

  window.addEventListener(
    'scroll',
    (e) => {
      if (!openContext) return;
      if (openContext.menu?.contains(e.target as Node)) return;
      closeSelect(openContext, false);
    },
    true
  );

  window.addEventListener('cadence:close-menus', (e) => {
    const detail = (e as CustomEvent<{ source?: string }>).detail;
    if (detail?.source !== 'custom-select') closeAllCustomSelects(false);
  });
}
