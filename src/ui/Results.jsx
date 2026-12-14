/* Results: an animated header (found total counting up, disk meter, the
   mark), then what was found, your selection, category cards with one
   detail list, the disk map, history, and the Move to Trash dock. */

import { useId } from 'react';
import path from 'path';
import { Notice } from 'obsidian';
import { formatBytes, KIND_LABEL, colorFor, rebuildHint, ago, byRepo, regrows, gainSplit, dockerRawNote } from '../core.js';
import { HOME, PLATFORM, WORDS, tilde, reveal } from '../platform.js';
import { meterParts, donutGradient } from './model.js';
import { shareText } from '../drive.js';
import { Logo } from './Logo.jsx';
import { Brand, ChartHost, CheckBox, CountUp, Icon, Sky, plural, vars } from './parts.jsx';
import { DiskChips, LowDisk, TrashNote, ScanNote, History, BlindSpot } from './cards.jsx';

const GROUP_LIMIT = 50;
const REBUILD = /^(npm|cargo|pip|uv|pod|bower|mvn|composer|\.\/gradlew|flutter|swift) /;

const BADGE = { safe: ['is-safe', 'Safe to clear'], check: ['is-review', 'Review first'], keep: ['is-keep', 'Kept'] };
/* Groups listed by the repo each worktree belongs to, with a total per repo. */
const BY_REPO = new Set(['worktrees', 'worktreesBuildOnly', 'worktreesKept']);

/** A small label on a row: "regrows" on caches, "in use" on rows a program runs from. */
function Tag({ kind, children }) {
  return <span className={`purge-tag is-${kind}`}>{children}</span>;
}

function Badge({ label }) {
  const [cls, text] = BADGE[label] || BADGE.check;
  return <span className={`purge-badge ${cls}`}>{text}</span>;
}

/** "A", "A and B", "A, B and C". */
function listText(xs) {
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** A row that is only shown: what it is, why it stays or the command that clears it, and its size. */
function InfoRow({ node, color, busy = null }) {
  const b = node.breaks;
  const copy = () => {
    navigator.clipboard.writeText(node.command).then(() => new Notice('Command copied.'), () => new Notice('Could not copy the command.'));
  };
  return (
    <li className="purge-row purge-row-info">
      <span className="purge-row-label">
        <span className="purge-row-name"><i className="purge-dot" style={vars({ '--purge-swatch': color })} />{node.name}{busy && <Tag kind="busy">in use</Tag>}</span>
        {node.path && <small className="purge-row-meta">{tilde(node.path)}</small>}
        {busy && <small className="purge-row-warn">{`In use by ${busy}: a running program was started from here. Quit it before you remove anything.`}</small>}
        {node.note && <small className="purge-row-meta">{node.note}</small>}
        {b && (b.formulae.length > 0 || b.casks.length > 0 || b.path.length > 0) && (
          <ul className="purge-breaks" aria-label="What would stop working">
            {b.formulae.length > 0 && <li><b>Only here:</b> {b.formulae.join(', ')}</li>}
            {b.casks.length > 0 && <li><b>Casks only here:</b> {b.casks.join(', ')}</li>}
            {b.path.map(h => <li key={h.entry + h.from}><b>PATH:</b> <code>{h.entry}</code> ({h.from})</li>)}
          </ul>
        )}
        {node.command && (
          <span className="purge-cmd">
            <code>{node.command}</code>
            <button type="button" className="purge-link" aria-label={`Copy the command for ${node.name}`} onClick={copy}>Copy</button>
          </span>
        )}
      </span>
      <span className="purge-row-acts">
        {node.path && <button type="button" className="purge-link" aria-label={`Show ${node.name} in ${WORDS.fileManager}`} onClick={() => reveal(node.path)}>Show</button>}
      </span>
      <span className="purge-row-size purge-num">{node.size == null ? 'size unknown' : formatBytes(node.size)}</span>
    </li>
  );
}

/** One row: checkbox, name + detail, Open/Map and Show, size. */
function Item({ view, node, where = false, drill = false, color = null }) {
  const id = useId();
  const check = view.trashCheck(node);
  const can = !!(node.path && check.ok);
  const picked = can && view.selected.has(node.path);
  const detail = [];
  if (where && node.path) detail.push(tilde(path.dirname(node.path)));
  if (node.kind === 'app' && node.lastUsed) detail.push(`opened ${ago(node.lastUsed)}`);
  else if (node.mtime && node.path) detail.push(`changed ${ago(node.mtime)}`);
  if (where && (node.kind === 'deps' || node.kind === 'build' || node.parent?.path === path.join(HOME, '.cargo', 'build'))) {
    const hint = rebuildHint(node, HOME, PLATFORM);
    if (hint) detail.push(REBUILD.test(hint) ? `${hint} brings it back` : hint);
  }
  if (node.reason) detail.push(node.reason);
  const docker = dockerRawNote(node);
  if (docker) detail.push(docker);
  const again = regrows(node, HOME, PLATFORM);
  if (node.skipped) detail.push('cloud folder, measured only');
  if (node.denied) detail.push(`hidden by ${WORDS.os}`);
  const canDrill = drill && node.isDir && node.children && node.children.length;

  return (
    <li className="purge-row">
      <CheckBox
        id={id}
        className={node.path ? '' : 'is-hidden'}
        disabled={!can}
        checked={picked}
        onChange={e => view.toggle(node, e.target.checked)}
      />
      <label htmlFor={id} className="purge-row-label">
        <span className="purge-row-name"><i className="purge-dot" style={vars({ '--purge-swatch': color || colorFor(node.kind, view.dark) })} />{node.name}{again && <Tag kind="regrows">regrows</Tag>}</span>
        {detail.length > 0 && <small className="purge-row-meta">{detail.join(' · ')}</small>}
        {node.path && !check.ok && <small className="purge-row-locked"><Icon name="lock" />{check.reason}</small>}
        {node.path && check.ok && check.warn && <small className={`purge-row-warn${picked ? ' is-on' : ''}`}>{check.warn}</small>}
      </label>
      <span className="purge-row-acts">
        {canDrill && <button type="button" className="purge-link" aria-label={`Open ${node.name} on the disk map`} onClick={() => view.drill(node)}>Open</button>}
        {!canDrill && !drill && node.path && node.parent && <button type="button" className="purge-link" aria-label={`Show ${node.name} on the disk map`} onClick={() => view.showOnMap(node)}>Map</button>}
        {node.path && <button type="button" className="purge-link" aria-label={`Show ${node.name} in ${WORDS.fileManager}`} onClick={() => reveal(node.path)}>Show</button>}
      </span>
      <span className="purge-row-size purge-num">{formatBytes(node.size)}</span>
    </li>
  );
}

/** Why nothing (or less) was offered: what the rules matched in places Purge never moves. */
function blockedLine(view) {
  const b = view.blocked;
  if (!b || !b.count) return '';
  const one = b.count === 1;
  return `${plural(b.count, 'item')} (${formatBytes(b.size)}) ${one ? 'is' : 'are'} in places Purge never moves, such as system folders or this vault, so ${one ? 'it was' : 'they were'} left out.`;
}

function Hero({ view, found, groups }) {
  const m = meterParts(view.disk, found);
  const busy = !!view.trashing;
  const safe = groups.filter(g => g.safe).map(g => g.title);
  return (
    <header className="purge-panel purge-hero purge-hero-res">
      <Sky />
      <Brand>
        <button type="button" className="purge-btn purge-btn-glass purge-btn-sm" disabled={busy} onClick={() => view.chooseNew()}>New scan</button>
        <button type="button" className="purge-btn purge-btn-glass purge-btn-sm" disabled={busy || !view.lastLoc} onClick={() => view.rescan()}>
          <Icon name="refresh-cw" />Rescan
        </button>
      </Brand>
      <div className="purge-hero-in purge-fade">
        <div className="purge-hero-tx">
          <p className="purge-kicker purge-d0">Scan complete · {view.stats?.label}</p>
          <h1 className="purge-hero-big purge-num purge-d1" data-screen-title tabIndex={-1}><CountUp value={found} /><span className="purge-sr"> found to review</span></h1>
          <p className="purge-hero-sub purge-d2">
            {found > 0
              ? `found to review across ${groups.length} ${groups.length === 1 ? 'category' : 'categories'}.${safe.length ? ` ${listText(safe)} ${safe.length > 1 ? 'are' : 'is'} safe to clear; look over the rest first.` : ' Look each one over before you move it.'}`
              : view.blocked?.count
                ? `Nothing here that Purge can move. ${blockedLine(view)}`
                : 'Nothing obvious to clean here. The disk map below shows where the space went.'}
          </p>
        </div>
        <div className="purge-hero-mark purge-d3"><Logo size="lg" /></div>
      </div>
      <div className="purge-hero-foot purge-fade">
        <div className="purge-d4"><DiskChips disk={view.disk} found={m ? found : null} /></div>
        {m && (
          <div
            className={`purge-meter purge-d5${m.low ? ' is-low' : ''}`}
            role="img"
            aria-label={`Disk: ${formatBytes(view.disk.free)} free of ${formatBytes(view.disk.total)}, ${formatBytes(found)} of the used space found to review`}
            style={vars({ '--purge-used': `${m.rest}%`, '--purge-review': `${m.review}%` })}
          >
            <i className="purge-meter-used" /><i className="purge-meter-review" />
          </div>
        )}
        <LowDisk disk={view.disk} />
      </div>
    </header>
  );
}

/** The whole drive: what was found next to everything else on it. Hidden when the numbers can't be shown truthfully. */
function DriveCard({ view }) {
  const d = view.drive();
  if (!d) return null;
  const dark = view.dark;
  const key = [
    ['Safe to clear', colorFor('cache', dark), ''],
    ['Review first', colorFor('folder', dark), ''],
    ['Staying', colorFor('staying', dark), ''],
    ['Not scanned', colorFor('unscanned', dark), ' is-out'],
    ['Free', null, ' is-free'],
  ];
  const whole = view.lastLoc?.machine;
  return (
    <section className="purge-card purge-drive" aria-labelledby="purge-t-drive">
      <h2 id="purge-t-drive">Whole-drive map</h2>
      <p className="purge-sub">
        {whole
          ? 'The entire drive, sized by space. Coloured tiles are what this scan found; grey is staying.'
          : `The entire drive, sized by space. Only ${view.stats?.label || 'the folder you picked'} was scanned; the rest of the drive is shown as Not scanned.`}
      </p>
      <div className="purge-drive-sum">
        <b className="purge-num">{formatBytes(d.found)}</b>
        <span className="purge-drive-mid">
          {`of ${formatBytes(d.total)} can be cleared: ${shareText(d.found, d.total)} of the drive, ${shareText(d.found, d.used)} of used space.`}
        </span>
        <span className="purge-num">Free {formatBytes(d.free)} → <b>{formatBytes(d.freeAfter)}</b></span>
      </div>
      <ChartHost host={view.hosts.drive} />
      <ul className="purge-legend purge-drive-key">
        {key.map(([label, color, cls]) => (
          <li key={label}><i className={`purge-drive-sw${cls}`} style={vars({ '--cat': color })} />{label}</li>
        ))}
      </ul>
    </section>
  );
}

function Found({ view, groups }) {
  return (
    <section className="purge-card purge-d0" aria-labelledby="purge-t-found">
      <h2 id="purge-t-found">What was found</h2>
      {groups.length === 0 ? (
        <p className="purge-sub">Nothing obvious to clean in this scan. Use the disk map below to look around, or scan a bigger place.</p>
      ) : (
        <>
          <p className="purge-sub">Each tile is one item, sized by the space it takes. Click a tile to select it, or a colour below to open its list.</p>
          <ChartHost host={view.hosts.found} />
          <div className="purge-legend">
            {groups.map(g => (
              <button key={g.key} type="button" aria-label={`Show the ${g.title} list`} onClick={() => view.goToSection(g.key)}>
                <i className="purge-sw" style={vars({ '--cat': g.color })} />{g.title}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Selection({ view, found }) {
  const { count, size } = view.picked();
  if (!count) {
    return (
      <section className="purge-card purge-sel is-empty purge-d1" aria-labelledby="purge-t-sel">
        <div className="purge-sel-tx">
          <h2 id="purge-t-sel">Your selection</h2>
          <p className="purge-sel-note">Nothing selected yet. Tick items below or click tiles above.</p>
        </div>
      </section>
    );
  }
  const grad = donutGradient(view.selectionRows());
  const free = view.disk ? view.disk.free : null;
  // The ring's centre: how much of what was found this selection is.
  const share = found > 0 ? Math.min(100, (size / found) * 100) : null;
  const centre = share == null ? count : share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
  const gain = gainSplit(view.picked().nodes, HOME, PLATFORM);
  return (
    <section className="purge-card purge-sel purge-d1" aria-labelledby="purge-t-sel">
      <div className={`purge-donut${grad ? ' is-on' : ''}`} style={grad ? vars({ '--purge-donut': grad }) : undefined} aria-hidden="true"><b>{centre}</b></div>
      <div className="purge-sel-tx">
        <h2 id="purge-t-sel">Your selection</h2>
        <div className="purge-sel-big purge-num">{formatBytes(size)}</div>
        <p className="purge-sel-note">
          {`${plural(count, 'item')} selected` + (share != null ? `, ${centre} of what was found.` : '.')
            + (free != null ? ` Free space goes from ${formatBytes(free)} to ${formatBytes(free + size)} once ${WORDS.theTrash} is emptied.` : '')}
        </p>
        {gain.regrows > 0 && (
          <p className="purge-sel-gain purge-num">
            <span><b>{formatBytes(gain.lasting)}</b> lasting</span>
            <span><b>{formatBytes(gain.regrows)}</b> one-off: caches refill, often within hours</span>
          </p>
        )}
      </div>
    </section>
  );
}

function Categories({ view, groups, shown }) {
  if (!groups.length) return null;
  return (
    <div className="purge-cat-grid purge-d2">
      {groups.map(g => {
        const k = g.items.filter(n => view.selected.has(n.path)).length;
        const total = g.items.reduce((s, n) => s + n.size, 0);
        return (
          <button key={g.key} type="button" className="purge-cat-card" aria-pressed={shown && shown.key === g.key} onClick={() => view.goToSection(g.key)} style={vars({ '--cat': g.color, '--purge-fill': g.items.length ? k / g.items.length : 0 })}>
            <span className="purge-cat-top"><i className="purge-sw" />{g.title}</span>
            <Badge label={g.label} />
            <span className="purge-cat-big purge-num">{formatBytes(total)}</span>
            <span className="purge-cat-meta">{`${plural(g.items.length, 'item')} · ${g.info ? 'shown, not moved' : `${k} selected`}`}</span>
            <span className="purge-cat-bar"><i /></span>
          </button>
        );
      })}
    </div>
  );
}

function Detail({ view, g }) {
  if (!g) return null;
  if (g.info) {
    return (
      <section className="purge-card purge-detail purge-d3" style={vars({ '--cat': g.color })} aria-labelledby="purge-t-detail">
        <div className="purge-detail-head">
          <h2 id="purge-t-detail"><i className="purge-sw" />{g.title}<Badge label={g.label} /></h2>
        </div>
        <p className="purge-sub">{g.note}</p>
        {BY_REPO.has(g.key)
          ? <RepoGroups items={g.items} render={n => <InfoRow key={n.path || n.name} node={n} color={g.color} busy={view.inUse.get(n.path)} />} />
          : (
            <ul className="purge-rows">
              {g.items.slice(0, GROUP_LIMIT).map(n => <InfoRow key={n.path || n.name} node={n} color={g.color} busy={view.inUse.get(n.path)} />)}
            </ul>
          )}
      </section>
    );
  }
  const k = g.items.filter(n => view.selected.has(n.path)).length;
  const rest = g.items.slice(GROUP_LIMIT);
  return (
    <section className="purge-card purge-detail purge-d3" style={vars({ '--cat': g.color })} aria-labelledby="purge-t-detail">
      <div className="purge-detail-head">
        <h2 id="purge-t-detail"><i className="purge-sw" />{g.title}<Badge label={g.label} /></h2>
        <label className="purge-all">
          <CheckBox
            checked={k > 0 && k === g.items.length}
            indeterminate={k > 0 && k < g.items.length}
            disabled={!!view.trashing}
            onChange={e => view.setGroup(g, e.target.checked)}
            aria-label={`Select everything in ${g.title}`}
          />
          Select all
        </label>
      </div>
      <p className="purge-sub">{g.note}{g.busy ? ` ${g.busy} more left out: an app has them open or a running program was started from them.` : ''}</p>
      {BY_REPO.has(g.key)
        ? <RepoGroups items={g.items} render={n => <Item key={n.path} view={view} node={n} color={g.color} where />} />
        : (
          <ul className="purge-rows">
            {g.items.slice(0, GROUP_LIMIT).map(n => <Item key={n.path} view={view} node={n} color={g.color} where />)}
          </ul>
        )}
      {rest.length > 0 && (
        <p className="purge-more-note">{`…and ${plural(rest.length, 'smaller one')} (${formatBytes(rest.reduce((a, n) => a + n.size, 0))}). Select all ticks them too.`}</p>
      )}
    </section>
  );
}

/** Worktree rows under one heading per repo, each with its count and total. */
function RepoGroups({ items, render }) {
  return byRepo(items).map(r => (
    <div key={r.repo || 'other'} className="purge-repo">
      <h3 className="purge-repo-head">
        <span>{r.name}</span>
        <small className="purge-row-meta">{`${plural(r.count, 'worktree')}${r.repo ? ` · ${tilde(r.repo)}` : ''}`}</small>
        <b className="purge-num">{formatBytes(r.size)}</b>
      </h3>
      <ul className="purge-rows">{r.items.slice(0, GROUP_LIMIT).map(render)}</ul>
    </div>
  ));
}

function EmptyGroups({ groups: all }) {
  const groups = all.filter(g => !g.info); // tools and your data are simply hidden when there is nothing to show
  const none = groups.filter(g => !g.items.length);
  // When nothing at all was found, the card above already says so.
  if (!none.length || none.length === groups.length) return null;
  return (
    <p className="purge-none">
      Nothing found in {none.map(g => (g.busy ? `${g.title} (${g.busy} in use, left alone)` : g.title)).join(', ')}.
    </p>
  );
}

function DiskMap({ view, narrow }) {
  const cur = view.current;
  if (!cur) return null;
  // On a narrow pane the list is open from the start: the map is hard to use there, and mouse-only.
  const open = view.listOpen ?? narrow;
  const kids = view.kids(cur);
  const kinds = new Set(kids.map(c => c.kind));
  return (
    <section className="purge-card purge-map-card" aria-labelledby="purge-t-map">
      <h2 id="purge-t-map">Disk map</h2>
      <p className="purge-sub">Everything this scan found, sized by space. Click a folder to zoom into it, or a file to select it.</p>
      <div className="purge-crumbs">
        {view.trail.length > 1 && (
          <button type="button" className="purge-btn purge-btn-sm purge-btn-icon" aria-label="Up one level" onClick={() => view.goTo(view.trail.length - 2)}>
            <Icon name="chevron-left" />
          </button>
        )}
        {view.trail.map((n, i) => (
          <span key={i} className="purge-crumb-wrap">
            {i > 0 && <span className="purge-crumb-sep">›</span>}
            <button type="button" className={`purge-crumb${i === view.trail.length - 1 ? ' is-current' : ''}`} onClick={() => view.goTo(i)}>{n.name}</button>
          </span>
        ))}
        <span className="purge-crumb-size purge-num">{formatBytes(cur.size)}</span>
      </div>
      {kids.length ? (
        <ChartHost host={view.hosts.map} />
      ) : (
        <div className="purge-map-empty">
          {cur.denied ? `${WORDS.os} would not let Obsidian look inside this folder.` : cur.skipped ? 'Cloud folder: not opened, so nothing is downloaded.' : 'Nothing big in here.'}
        </div>
      )}
      <ul className="purge-legend purge-legend-kinds">
        {Object.keys(KIND_LABEL).filter(k => kinds.has(k)).map(k => (
          <li key={k}><i className="purge-sw" style={vars({ '--cat': colorFor(k, view.dark) })} />{KIND_LABEL[k]}</li>
        ))}
      </ul>
      {kids.length > 0 && (
        <button type="button" className={`purge-toggle${open ? ' is-open' : ''}`} aria-expanded={open} onClick={() => { view.listOpen = !open; view.render(); }}>
          {open ? 'Hide list' : `List ${plural(kids.length, 'item')}`}<Icon name="chevron-down" className="purge-chev" />
        </button>
      )}
      {open && kids.length > 0 && (
        <ul className="purge-rows purge-rows-scroll">
          {kids.map(k => <Item key={k.path || k.name} view={view} node={k} drill />)}
        </ul>
      )}
    </section>
  );
}

function Dock({ view }) {
  const { count, size } = view.picked();
  // Only there when it has something to do.
  if (!count && !view.trashing) return null;
  return (
    <div className="purge-dock-wrap">
      <div className="purge-dock">
        <span className="purge-dock-tot purge-num">
          {count ? <>{plural(count, 'item')} <span>· {formatBytes(size)}</span></> : <span>Moving…</span>}
        </span>
        {count > 0 && !view.trashing && <button type="button" className="purge-btn purge-btn-glass" onClick={() => view.clearSelection()}>Clear</button>}
        <button type="button" className="purge-btn purge-btn-blue" disabled={!count || !!view.trashing || !!view.scanning} onClick={() => view.confirmTrash()}>
          <Icon name="trash-2" />{view.trashing ? 'Moving…' : `Move to ${WORDS.trash}`}
        </button>
      </div>
    </div>
  );
}

export function Results({ view, narrow = false }) {
  const all = view.groups();
  const groups = all.filter(g => g.items.length && !g.info);
  const shownOnly = all.filter(g => g.items.length && g.info);
  const shown = view.shownGroup();
  const found = view.foundTotal();
  const denied = (view.stats?.deniedCount || 0) > 0;
  const shownPicked = shown ? shown.items.filter(n => view.selected.has(n.path)).length : 0;
  return (
    <section className="purge-screen purge-results">
      <Hero view={view} found={found} groups={groups} />
      <main className="purge-wrap purge-lift">
        <div className="purge-enter">
          <TrashNote view={view} />
          {denied && <ScanNote view={view} boxed />}
          <BlindSpot view={view} />
          <DriveCard view={view} />
          <Found view={view} groups={groups} />
          {groups.length > 0 && <Selection view={view} found={found} />}
          <Categories view={view} groups={[...groups, ...shownOnly]} shown={shown} />
          <Detail key={shown ? shown.key : 'none'} view={view} g={shown} />
          <p className="purge-sr" role="status">{shown ? `${shown.title}: ${plural(shown.items.length, 'item')}, ${shownPicked} selected.` : ''}</p>
          <EmptyGroups groups={all} />
        </div>
        <DiskMap view={view} narrow={narrow} />
        <History view={view} />
        {!denied && <ScanNote view={view} />}
      </main>
      <Dock view={view} />
    </section>
  );
}
