/**
 * ADVERSARY A4 · SPEC-CONFORMANCE — MVP features that are SILENTLY DROPPED (stubbed, never wired).
 *
 * The scaffold implements the hard CORE (transform math, spatial index, renderer draw paths,
 * server store/LWW/persistence, style panel, style painter, shape libraries, .wbx skeleton) but
 * leaves whole MVP features as TODO stubs that no runtime path ever reaches. The build prompt is
 * explicit: "do NOT silently drop any feature in the MVP scope" and "Keep every MVP feature in
 * scope; call out anything deferred to 'plus' explicitly in the README." These are MVP, not plus.
 *
 * Each assertion cites the exact source fact proving the feature is inert. STATIC scans (no DOM /
 * no npm), mirroring packages/server/src/__tests__/adversary/*_static.test.ts. ALL FAIL today.
 *
 * Run: cd packages/client && npx vitest run tests/adversary/mvp_feature_wiring_static.test.ts
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SRC = join(HERE, '..', '..', 'src');
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const APP = strip(read('App.tsx'));
const EDITOR = strip(read('core', 'Editor.ts'));
const PRESENCE = strip(read('core', 'Presence.ts'));
const TIMERBAR = strip(read('ui', 'TimerBar.tsx'));
const PRESENCEBAR = strip(read('ui', 'PresenceBar.tsx'));

describe('A4 · MVP feature wiring — stubbed features must actually be wired', () => {
  // ─── FW-1 · P0 · App never connects sync / loads a board / starts the editor loop ───
  it('[P0][FW-1] App.tsx wires the SyncClient + loads a board (multi-user is the premise)', () => {
    // App.useEffect constructs `new Editor(stage)` then leaves a bare
    //   "TODO (B2/B3): connect sync (SyncClient), load board, start render loop."
    const connectsSync = /new\s+SyncClient|\.connect\s*\(/.test(APP);
    const loadsBoard = /loadBoard\s*\(/.test(APP);
    expect(
      connectsSync && loadsBoard,
      'FW-1 (P0): App.tsx constructs an Editor but never instantiates/`connect()`s a SyncClient ' +
        'and never calls loadBoard(). The entire premise — "Open the same board URL → join the ' +
        'same live session" (feature 1) — does not run. The app shows an empty canvas with no ' +
        'document and no realtime.',
    ).toBe(true);
  });

  // ─── FW-2 · P0 · Editor.intents are never populated (B4 mutation logic absent) ───
  it('[P0][FW-2] Editor assigns real intent handlers (select/drag/resize/create/connect)', () => {
    // PointerStateMachine calls editor.intents.selectAt?.() etc. with optional chaining, but
    // NOTHING ever assigns editor.intents.* — so every gesture is a silent no-op.
    const assignsIntents =
      /intents\s*\.\s*(selectAt|dragStart|dragMove|createShape|resizeMove|connectEnd|marqueeCommit)\s*=/.test(EDITOR) ||
      /intents\s*=\s*\{[^}]*(selectAt|createShape|dragStart)/.test(EDITOR) ||
      /this\.intents\.[a-zA-Z]+\s*=/.test(EDITOR);
    expect(
      assignsIntents,
      'FW-2 (P0): no intent handler is ever assigned to editor.intents. The PointerStateMachine ' +
        'invokes editor.intents.selectAt?/dragStart?/createShape?/resizeMove?/connectEnd? with ' +
        'optional chaining, so selection, move (feature 2), resize/scale (feature 3), connector ' +
        'draw (feature 7) and shape creation are ALL inert no-ops. The Editor comment concedes ' +
        '"Object mutation … is left for B4; stubs below."',
    ).toBe(true);
  });

  // ─── FW-3 · P0 · Editor mutation does not emit DocOps (no sync of edits) ───
  it('[P0][FW-3] addShape/updateShape/deleteShape emit a DocOp to the sync layer', () => {
    // These three methods mutate the local array + index only; each ends with a
    //   "TODO(B4): push {kind:'upsert'...} DocOp" and never touches a SyncClient.
    const emits = /(emitOp|sendOp|syncClient|docOp|DocOp)\s*[\(.]/i.test(EDITOR);
    expect(
      emits,
      'FW-3 (P0): Editor.addShape/updateShape/deleteShape only touch the local model + spatial ' +
        'index; none emits a DocOp. Edits never reach the server, so nothing syncs between ' +
        'clients and nothing persists (feature 1, feature 9 autosave). Decision #1 connector ' +
        'cascade on client delete is also a TODO.',
    ).toBe(true);
  });

  // ─── FW-4 · P1 · Shared timer is a hardcoded placeholder ───
  it('[P1][FW-4] TimerBar renders live remaining time + emits timer ops (feature 4)', () => {
    // TimerBar returns a literal <div>05:00</div> with a TODO; no endsAt math, no controls.
    const hardcoded = /<div[^>]*>\s*05:00\s*<\/div>/.test(TIMERBAR);
    const hasLogic = /(timerRemainingMs|endsAt|start|pause|reset|durationMs)/.test(TIMERBAR);
    expect(
      !hardcoded && hasLogic,
      'FW-4 (P1): TimerBar is a static placeholder — it renders the literal string "05:00" and ' +
        'carries "TODO: render remaining = endsAt - Date.now(); controls emit a timer DocOp". ' +
        'Feature 4 (shared synced countdown with start/pause/reset/set-duration) is unimplemented ' +
        'in the UI even though the shared/types timer helpers + server timer op exist.',
    ).toBe(true);
  });

  // ─── FW-5 · P1 · Presence / follow mode / avatar stack are stubs ───
  it('[P1][FW-5] PresenceManager implements applyRemote + follow easing; PresenceBar renders avatars', () => {
    // Presence.ts has only followPeer/presentToAll setters + a TODO for applyRemote/tickFollow/
    // expireGhosts. PresenceBar returns an empty <div aria-label="Collaborators" />.
    const presenceLogic = /(applyRemote|tickFollow|expireGhosts|interpolat|renderCursor)\s*[\(=]/.test(PRESENCE);
    const avatarStack = /map\s*\(|peers\./.test(PRESENCEBAR);
    expect(
      presenceLogic && avatarStack,
      'FW-5 (P1): feature 1 presence is stubbed — PresenceManager has no applyRemote/tickFollow/ ' +
        'expireGhosts/interpolation (only followPeer/presentToAll setters + a TODO), and ' +
        'PresenceBar renders an empty <div> instead of an avatar stack. Live cursors, ' +
        'follow-them / follow-me presenter mode, ghost-cursor TTL, and the avatar stack do not run.',
    ).toBe(true);
  });

  // ─── FW-6 · P1 · No image upload path (file-picker / paste / drag-drop) is wired ───
  it('[P1][FW-6] image upload is wired for file-picker AND clipboard paste AND drag-drop (feature: Images)', () => {
    // Toolbar only dispatches a 'wb:pick-image' CustomEvent; NOTHING listens for it, and there is
    // no 'paste'/'drop'/'dragover' handler anywhere. assets.ts uploadAsset() is never called.
    const pasteOrDrop = /addEventListener\(\s*['"](paste|drop|dragover)['"]/.test(APP + EDITOR);
    const pickImageListener = /addEventListener\(\s*['"]wb:pick-image['"]/.test(APP + EDITOR);
    expect(
      pasteOrDrop && pickImageListener,
      'FW-6 (P1): the Images feature mandates upload via "file picker, clipboard paste, AND ' +
        'drag-drop of files onto the canvas." Toolbar only fires a wb:pick-image event with no ' +
        'listener; there is no paste/drop/dragover handler and uploadAsset() is never invoked.',
    ).toBe(true);
  });

  // ─── FW-7 · P1 · No z-order / grouping / copy-paste / shortcuts commands ───
  it('[P1][FW-7] layering, grouping, copy/paste/duplicate and keyboard shortcuts exist (features 5,6,9)', () => {
    const all = EDITOR + APP + strip(read('core', 'PointerStateMachine.ts'));
    const zorder = /(bringToFront|sendToBack|bringForward|sendBackward|reorder)/.test(all);
    const grouping = /(group|ungroup)\s*\(/i.test(all);
    const clipboard = /(copy|paste|duplicate)\s*\(/i.test(all);
    const shortcuts = /addEventListener\(\s*['"]keydown['"]/.test(all);
    expect(
      zorder && grouping && clipboard && shortcuts,
      'FW-7 (P1): no implementation of z-order commands (feature 5), group/ungroup (feature 6), ' +
        'copy/paste/duplicate (feature 9), nor any keydown shortcut handler. The protocol defines ' +
        'a reorder op but no client code emits it; grouping (type:"group") is modeled but never ' +
        'created; UndoStack exists but nothing binds Ctrl+Z.',
    ).toBe(true);
  });

  // ─── FW-8 · P1 · No PNG export path (feature 9 / 13) ───
  it('[P1][FW-8] PNG export of selection/frame/whole board exists (feature 9 & 13)', () => {
    const all = EDITOR + APP + strip(read('core', 'Renderer.ts')) + strip(read('core', 'wbxFile.ts'));
    const png = /(toDataURL|toBlob|OffscreenCanvas|exportPng|exportPNG)/.test(all);
    expect(
      png,
      'FW-8 (P1): no PNG export anywhere — no toDataURL/toBlob/OffscreenCanvas/export fn. The MVP ' +
        'requires "PNG of selection/frame/whole board (render shapes to an offscreen canvas at ' +
        'export resolution)". Only the .wbx skeleton exists (and it is not lossless — see ' +
        'wbx_lossless.test.ts).',
    ).toBe(true);
  });

  // ─── FW-9 · P2 · No Yjs text CRDT for notes/tables/text (collaboration model) ───
  it('[P2][FW-9] character-level text merging (Yjs) is present for notes/tables/text', () => {
    const all = EDITOR + APP + strip(read('core', 'SyncClient.ts'));
    const yjs = /(yjs|Y\.Doc|Y\.Text|@tldraw\/sync|awareness)/i.test(all);
    expect(
      yjs,
      'FW-9 (P2): the collaboration model says "Use a CRDT (Yjs) only for text inside ' +
        'notes/tables/text blocks, where character-level merging matters." No Yjs/CRDT is wired ' +
        '(ARCHITECTURE concedes it is a "later" item). Concurrent text edits resolve as whole-shape ' +
        'LWW, silently clobbering a peer\'s typing. Acceptable only if explicitly deferred in README.',
    ).toBe(true);
  });
});
