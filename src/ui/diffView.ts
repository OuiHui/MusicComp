import { formatBarRanges, type FieldDiffItem, type NoteDiffItem, type ProjectDiff, type TrackDiff } from '../core/projectDiff';

export type DiffFilter = 'all' | 'bars' | 'notes' | 'chords' | 'settings';

export interface RenderDiffOptions {
  compact?: boolean;
  filter?: DiffFilter;
  showFilters?: boolean;
  maxNotesPerTrack?: number;
  expandedTracks?: Set<string>;
  fromLabel?: string;
  toLabel?: string;
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function kindSign(kind: 'added' | 'removed' | 'modified'): string {
  if (kind === 'added') return '+';
  if (kind === 'removed') return '−';
  return '~';
}

function kindClass(kind: 'added' | 'removed' | 'modified'): string {
  if (kind === 'added') return 'is-added';
  if (kind === 'removed') return 'is-removed';
  return 'is-modified';
}

function renderFieldRow(item: FieldDiffItem): string {
  const valHtml =
    item.kind === 'added'
      ? `<span class="diff-val-after">${esc(item.after ?? '')}</span>`
      : item.kind === 'removed'
        ? `<span class="diff-val-before">${esc(item.before ?? '')}</span>`
        : `<span class="diff-val-before">${esc(item.before ?? '')}</span><span class="diff-arrow">→</span><span class="diff-val-after">${esc(item.after ?? '')}</span>`;

  return `
    <div class="diff-row ${kindClass(item.kind)}">
      <span class="diff-sign">${kindSign(item.kind)}</span>
      <span class="diff-key">${esc(item.label)}</span>
      <span class="diff-vals">${valHtml}</span>
    </div>
  `;
}

function renderNoteGroupByBar(items: NoteDiffItem[], maxNotes: number, expanded: boolean): string {
  const shown = expanded ? items : items.slice(0, maxNotes);
  const byBar = new Map<number, NoteDiffItem[]>();
  for (const n of shown) {
    const arr = byBar.get(n.bar);
    if (arr) arr.push(n);
    else byBar.set(n.bar, [n]);
  }

  const barBlocks = [...byBar.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bar, list]) => {
      const rows = list
        .map((n) => {
          let body = '';
          if (n.kind === 'added') {
            body = `<span class="diff-note-pill is-added">${esc(n.afterLabel ?? n.noteLabel)}</span>`;
          } else if (n.kind === 'removed') {
            body = `<span class="diff-note-pill is-removed">${esc(n.beforeLabel ?? n.noteLabel)}</span>`;
          } else {
            body = `<span class="diff-val-before">${esc(n.beforeLabel ?? '')}</span><span class="diff-arrow">→</span><span class="diff-val-after">${esc(n.afterLabel ?? n.noteLabel)}</span>`;
          }
          const detailStr = n.kind === 'modified' ? n.details.join(' · ') : '';
          return `
            <div class="diff-note-row ${kindClass(n.kind)}">
              <span class="diff-sign">${kindSign(n.kind)}</span>
              <span class="diff-pos">${esc(n.posLabel)}</span>
              <span class="diff-note-main">${body}</span>
              ${detailStr ? `<span class="diff-note-detail">${esc(detailStr)}</span>` : ''}
            </div>
          `;
        })
        .join('');
      return `
        <div class="diff-bar-group">
          <div class="diff-bar-label">Bar ${bar + 1}</div>
          <div class="diff-bar-rows">${rows}</div>
        </div>
      `;
    })
    .join('');

  const overflow = items.length - shown.length;
  const moreBtn =
    overflow > 0
      ? `<button type="button" class="diff-expand-btn" data-diff-expand-notes="1">Show ${overflow} more note change${overflow === 1 ? '' : 's'}…</button>`
      : '';

  return `${barBlocks}${moreBtn}`;
}

function renderTrackCard(track: TrackDiff, maxNotes: number, expanded: boolean, compact: boolean): string {
  const statusBadge =
    track.status === 'added'
      ? '<span class="diff-chip is-added">Track added</span>'
      : track.status === 'removed'
        ? '<span class="diff-chip is-removed">Track removed</span>'
        : '';

  const countsHtml = [
    track.noteCounts.added > 0 ? `<span class="diff-mini-count is-added">+${track.noteCounts.added}</span>` : '',
    track.noteCounts.removed > 0 ? `<span class="diff-mini-count is-removed">−${track.noteCounts.removed}</span>` : '',
    track.noteCounts.modified > 0 ? `<span class="diff-mini-count is-modified">~${track.noteCounts.modified}</span>` : '',
  ]
    .filter(Boolean)
    .join('');

  const metaHtml = track.metaChanges.length
    ? `<div class="diff-rows-list">${track.metaChanges.map(renderFieldRow).join('')}</div>`
    : '';

  const notesHtml = track.noteChanges.length
    ? renderNoteGroupByBar(track.noteChanges, maxNotes, expanded)
    : '';

  const roleColor =
    track.role === 'melody'
      ? '#5A9BD4'
      : track.role === 'harmony'
        ? '#E5A23A'
        : track.role === 'bass'
          ? '#4FA88B'
          : '#E8E4DA';

  return `
    <div class="diff-track-card ${compact ? 'is-compact' : ''}" data-diff-track="${esc(track.trackKey)}">
      <div class="diff-track-header">
        <span class="flex items-center gap-1.5 min-w-0">
          <span class="w-2 h-2 rounded-full shrink-0" style="background:${roleColor}"></span>
          <span class="font-semibold text-[11.5px] text-[#E8E4DA] truncate">${esc(track.trackName)}</span>
          ${statusBadge}
        </span>
        <span class="flex items-center gap-1 shrink-0">${countsHtml}</span>
      </div>
      ${metaHtml}
      ${notesHtml}
    </div>
  `;
}

export function renderDiffSummaryChips(diff: ProjectDiff): string {
  if (diff.isEmpty) {
    return `<span class="diff-chip is-neutral">No changes</span>`;
  }
  const chips: string[] = [];
  if (diff.isInitial) {
    chips.push(`<span class="diff-chip is-info">Initial version</span>`);
  }
  if (diff.bars.delta > 0) {
    chips.push(`<span class="diff-chip is-added">+${diff.bars.delta} bar${diff.bars.delta === 1 ? '' : 's'} (${esc(formatBarRanges(diff.bars.addedBars))})</span>`);
  } else if (diff.bars.delta < 0) {
    chips.push(`<span class="diff-chip is-removed">−${Math.abs(diff.bars.delta)} bar${Math.abs(diff.bars.delta) === 1 ? '' : 's'} (${esc(formatBarRanges(diff.bars.removedBars))})</span>`);
  } else {
    chips.push(`<span class="diff-chip is-neutral">${diff.bars.to} bar${diff.bars.to === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.notesAdded > 0) {
    chips.push(`<span class="diff-chip is-added">+${diff.counts.notesAdded} note${diff.counts.notesAdded === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.notesRemoved > 0) {
    chips.push(`<span class="diff-chip is-removed">−${diff.counts.notesRemoved} note${diff.counts.notesRemoved === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.notesModified > 0) {
    chips.push(`<span class="diff-chip is-modified">~${diff.counts.notesModified} changed</span>`);
  }
  if (diff.counts.chordsChanged > 0) {
    chips.push(`<span class="diff-chip is-info">${diff.counts.chordsChanged} chord${diff.counts.chordsChanged === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.tracksAdded > 0) {
    chips.push(`<span class="diff-chip is-added">+${diff.counts.tracksAdded} track${diff.counts.tracksAdded === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.tracksRemoved > 0) {
    chips.push(`<span class="diff-chip is-removed">−${diff.counts.tracksRemoved} track${diff.counts.tracksRemoved === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.settingsChanged > 0) {
    chips.push(`<span class="diff-chip is-modified">${diff.counts.settingsChanged} setting${diff.counts.settingsChanged === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.structureChanged > 0) {
    chips.push(`<span class="diff-chip is-info">${diff.counts.structureChanged} mark${diff.counts.structureChanged === 1 ? '' : 's'}</span>`);
  }
  if (diff.counts.fxChanged > 0) {
    chips.push(`<span class="diff-chip is-neutral">${diff.counts.fxChanged} FX/synth</span>`);
  }
  return chips.join('');
}

export function renderProjectDiffHtml(diff: ProjectDiff, options: RenderDiffOptions = {}): string {
  const compact = Boolean(options.compact);
  const filter: DiffFilter = options.filter ?? 'all';
  const maxNotes = options.maxNotesPerTrack ?? (compact ? 18 : 40);
  const expandedTracks = options.expandedTracks ?? new Set<string>();

  const headerCompare =
    options.fromLabel || options.toLabel
      ? `<div class="diff-compare-banner">
          <span class="font-mono-tech text-[10.5px] text-[#9A958B]">Comparing</span>
          <span class="version-flow-chip">${esc(options.fromLabel ?? 'Previous')} → ${esc(options.toLabel ?? 'Current')}</span>
        </div>`
      : '';

  if (diff.isEmpty) {
    return `
      <div class="diff-root ${compact ? 'is-compact' : ''}">
        ${headerCompare}
        <div class="diff-empty">No differences detected — these versions are identical.</div>
      </div>
    `;
  }

  const filterBar = options.showFilters
    ? `<div class="diff-filter-bar" role="tablist" aria-label="Filter changes">
        ${(
          [
            ['all', `All (${diff.totalChangeCount})`],
            ['bars', `Bars & Structure (${Math.abs(diff.bars.delta) + diff.counts.structureChanged})`],
            ['notes', `Notes (${diff.counts.notesAdded + diff.counts.notesRemoved + diff.counts.notesModified})`],
            ['chords', `Chords (${diff.counts.chordsChanged})`],
            ['settings', `Settings & FX (${diff.counts.settingsChanged + diff.counts.fxChanged})`],
          ] as Array<[DiffFilter, string]>
        )
          .map(
            ([id, label]) =>
              `<button type="button" class="diff-filter-pill ${filter === id ? 'is-active' : ''}" data-diff-filter="${id}">${esc(label)}</button>`
          )
          .join('')}
      </div>`
    : '';

  const showBars = filter === 'all' || filter === 'bars';
  const showSettings = filter === 'all' || filter === 'settings';
  const showChords = filter === 'all' || filter === 'chords';
  const showNotes = filter === 'all' || filter === 'notes';
  const showTrackMeta = filter === 'all' || filter === 'settings';

  const sections: string[] = [];

  // 1. Bars & Structure
  if (showBars && (diff.bars.delta !== 0 || diff.structure.length > 0)) {
    const barRow =
      diff.bars.delta > 0
        ? `<div class="diff-row is-added"><span class="diff-sign">+</span><span class="diff-key">Bars</span><span class="diff-vals"><span class="diff-val-before">${diff.bars.from}</span><span class="diff-arrow">→</span><span class="diff-val-after">${diff.bars.to} bars</span><span class="diff-extra">Added ${esc(formatBarRanges(diff.bars.addedBars))}</span></span></div>`
        : diff.bars.delta < 0
          ? `<div class="diff-row is-removed"><span class="diff-sign">−</span><span class="diff-key">Bars</span><span class="diff-vals"><span class="diff-val-before">${diff.bars.from}</span><span class="diff-arrow">→</span><span class="diff-val-after">${diff.bars.to} bars</span><span class="diff-extra">Removed ${esc(formatBarRanges(diff.bars.removedBars))}</span></span></div>`
          : '';

    const structRows = diff.structure
      .map(
        (s) => `
          <div class="diff-row ${kindClass(s.kind)}">
            <span class="diff-sign">${kindSign(s.kind)}</span>
            <span class="diff-key">Bar ${s.bar + 1}</span>
            <span class="diff-vals"><span class="text-[#DCD8CE]">${esc(s.summary.replace(/^Bar \d+:\s*/, ''))}</span></span>
          </div>
        `
      )
      .join('');

    sections.push(`
      <div class="diff-section">
        <div class="diff-section-title">Bars &amp; Structure</div>
        <div class="diff-rows-list">${barRow}${structRows}</div>
      </div>
    `);
  }

  // 2. Settings & Metadata
  if (showSettings && diff.settings.length > 0) {
    sections.push(`
      <div class="diff-section">
        <div class="diff-section-title">Song Settings &amp; Metadata</div>
        <div class="diff-rows-list">${diff.settings.map(renderFieldRow).join('')}</div>
      </div>
    `);
  }

  // 3. Chords
  if (showChords && diff.chords.length > 0) {
    const chordRows = diff.chords
      .map((c) => {
        const valHtml =
          c.kind === 'added'
            ? `<span class="diff-val-after">${esc(c.after ?? '')}</span>`
            : c.kind === 'removed'
              ? `<span class="diff-val-before">${esc(c.before ?? '')}</span>`
              : `<span class="diff-val-before">${esc(c.before ?? '')}</span><span class="diff-arrow">→</span><span class="diff-val-after">${esc(c.after ?? '')}</span>`;
        return `
          <div class="diff-row ${kindClass(c.kind)}">
            <span class="diff-sign">${kindSign(c.kind)}</span>
            <span class="diff-key">Bar ${c.bar + 1}${esc(c.beatLabel)}</span>
            <span class="diff-vals">${valHtml}</span>
          </div>
        `;
      })
      .join('');
    sections.push(`
      <div class="diff-section">
        <div class="diff-section-title">Chords (${diff.chords.length})</div>
        <div class="diff-rows-list">${chordRows}</div>
      </div>
    `);
  }

  // 4. Tracks & Notes
  if (showNotes || showTrackMeta) {
    const visibleTracks = diff.tracks
      .map((t) => {
        const filteredNotes = showNotes ? t.noteChanges : [];
        const filteredMeta = showTrackMeta ? t.metaChanges : [];
        if (filteredNotes.length === 0 && filteredMeta.length === 0 && t.status === 'modified') return null;
        return {
          ...t,
          noteChanges: filteredNotes,
          metaChanges: filteredMeta,
        };
      })
      .filter((t): t is TrackDiff => t !== null);

    if (visibleTracks.length > 0) {
      const label =
        diff.isInitial && compact
          ? `Tracks (${visibleTracks.length})`
          : showNotes && showTrackMeta
            ? 'Tracks & Notes'
            : showNotes
              ? 'Note Changes'
              : 'Track Settings & Synths';
      sections.push(`
        <div class="diff-section">
          <div class="diff-section-title">${label}</div>
          <div class="diff-tracks-list">
            ${visibleTracks
              .map((t) =>
                renderTrackCard(
                  t,
                  diff.isInitial && compact ? 6 : maxNotes,
                  expandedTracks.has(t.trackKey),
                  compact
                )
              )
              .join('')}
          </div>
        </div>
      `);
    }
  }

  // 5. Master FX & Other
  if (showSettings && (diff.masterChanges.length > 0 || diff.otherChanges.length > 0)) {
    sections.push(`
      <div class="diff-section">
        <div class="diff-section-title">Master Bus, Pads &amp; Automation</div>
        <div class="diff-rows-list">
          ${diff.masterChanges.map(renderFieldRow).join('')}
          ${diff.otherChanges.map(renderFieldRow).join('')}
        </div>
      </div>
    `);
  }

  const bodyHtml = sections.length
    ? sections.join('')
    : `<div class="diff-empty">No changes in this category.</div>`;

  return `
    <div class="diff-root ${compact ? 'is-compact' : ''}">
      ${headerCompare}
      <div class="diff-chips-row">${renderDiffSummaryChips(diff)}</div>
      ${filterBar}
      <div class="diff-body">${bodyHtml}</div>
    </div>
  `;
}

export function mountInteractiveDiff(
  container: HTMLElement,
  diff: ProjectDiff,
  baseOptions: Omit<RenderDiffOptions, 'filter' | 'expandedTracks'> = {}
): void {
  let activeFilter: DiffFilter = 'all';
  const expandedTracks = new Set<string>();

  const paint = () => {
    container.innerHTML = renderProjectDiffHtml(diff, {
      ...baseOptions,
      filter: activeFilter,
      expandedTracks,
    });

    container.querySelectorAll<HTMLButtonElement>('[data-diff-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = (btn.dataset.diffFilter as DiffFilter) || 'all';
        paint();
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-diff-expand-notes]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = btn.closest<HTMLElement>('[data-diff-track]');
        const tk = card?.dataset.diffTrack;
        if (tk) {
          expandedTracks.add(tk);
          paint();
        }
      });
    });
  };

  paint();
}
