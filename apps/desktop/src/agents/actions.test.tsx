// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, HubCmd, Model, Worktree } from '@/proto';
import { hub_ev } from '@/proto/fixtures.gen';
import type { CoreCmd, CorePort } from '@/shared/api';
import { Store, StoreProvider } from '@/store';
import { createRouter, RouterContext } from '@/app/router';
import { defaultWords, effortsFor, hasChanges, modelChoices, modelGroups, modelOf, nameProblem, newCmd, readyGroups, renameAgent, setEffort, setModel } from './actions';
import { AgentsScreen } from './AgentsScreen';
import { askEntityAction } from '@/app/menus/actions';
import { AgentSheet, NewAgentSheet } from './Tune';
import { keepSheet } from './sheet';

const P = 'acme-1a2b3c4d';
const ag = (name: string, over: Partial<Agent> = {}): Agent => ({ name, dir: name, main: name === 'main', status: 'idle', archived: false, title: '', purpose: '', since_ms: 1, waits: 0, watching: [], ...over });
const wt = (over: Partial<Worktree> = {}): Worktree => ({ path: '/p', branch: 'main', dirty: false, ahead: 0, behind: 0, ...over });

describe('agent actions, pure', () => {
  it('new: the brief, a name only when given, with_changes only with its own worktree', () => {
    expect(newCmd(P, { brief: '  ' })).toBeUndefined();
    expect(newCmd(P, { brief: ' fix the cart ' })).toEqual({ cmd: 'new', project: P, brief: 'fix the cart' });
    expect(newCmd(P, { brief: 'x', name: ' cart ', worktree: true, withChanges: true })).toEqual({ cmd: 'new', project: P, brief: 'x', name: 'cart', worktree: true, with_changes: true });
    expect(newCmd(P, { brief: 'x', withChanges: true })).toEqual({ cmd: 'new', project: P, brief: 'x' });
  });
  it('a name: not empty, letters digits dashes, not main, not taken (its own is fine)', () => {
    const list = [ag('main'), ag('p99'), ag('alerts')];
    expect(nameProblem('', list)).toBe('a name, please');
    expect(nameProblem('a b', list)).toBe('letters, digits and dashes only');
    expect(nameProblem('main', list)).toBe("'main' is the project's own");
    expect(nameProblem('p99', list)).toBe('p99 exists already');
    expect(nameProblem('p99', list, 'p99')).toBeUndefined();
    expect(nameProblem('perf-2', list)).toBeUndefined();
  });
  it('rename, model, effort send their typed commands; nothing for an empty or unchanged value', () => {
    const sent: HubCmd[] = [];
    const s = { command: (c: HubCmd) => sent.push(c) };
    expect(renameAgent(s, P, 'p99', 'p99')).toBe(false);
    expect(renameAgent(s, P, 'p99', ' perf ')).toBe(true);
    expect(setModel(s, P, 'p99', '')).toBe(false);
    expect(setModel(s, P, 'p99', 'anthropic/claude-opus-4', true)).toBe(true);
    expect(setEffort(s, P, 'p99', 'high')).toBe(true);
    expect(sent).toEqual([
      { cmd: 'rename', project: P, agent: 'p99', to: 'perf' },
      { cmd: 'model', project: P, agent: 'p99', model: 'anthropic/claude-opus-4', default: true },
      { cmd: 'effort', project: P, agent: 'p99', effort: 'high' },
    ]);
  });
  it('models offered: its own first, then the ones in use; his changes from his checkout only', () => {
    expect(modelChoices([ag('a', { model: 'x/1' }), ag('b', { model: 'y/2' }), ag('c', { model: 'x/1' })], 'y/2')).toEqual(['y/2', 'x/1']);
    expect(hasChanges([wt({ dirty: true, agent: 'p99' })])).toBe(false);
    expect(hasChanges([wt({ dirty: true })])).toBe(true);
  });
});

function setup(what: 'page' | 'new' = 'page') {
  const cmds: CoreCmd[] = [];
  const port: CorePort = { send: (c) => cmds.push(c), onEvent: () => () => undefined, onState: () => () => undefined, state: () => Promise.resolve('up') };
  const store = new Store(port);
  store.setCore('up');
  store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99', { model: 'openai/gpt-5', effort: 'medium' })] });
  store.apply({ ev: 'worktrees', project: P, items: [wt({ dirty: true })] });
  const router = createRouter({ screen: 'bise' });
  const done: boolean[] = [];
  const v = render(
    <StoreProvider store={store}>
      <RouterContext value={router}>
        {what === 'page' ? <AgentsScreen project={P} /> : <NewAgentSheet project={P} onDone={() => { done.push(true); }} />}
      </RouterContext>
    </StoreProvider>,
  );
  return { store, cmds, v, done };
}

/** The agent menu's Rename… / Change Model… on p99, as a pick would ask it (run.ts → useEntityAction). */
const ask = (action: 'rename' | 'change-model', agent = 'p99') => {
  act(() => {
    askEntityAction(action, { kind: 'agent', project: P, agent });
  });
};

afterEach(() => {
  cleanup();
  keepSheet(P, null);
});

describe('the agents screen: new, rename, model, reasoning', () => {
  it("New agent: the page's button opens the one new agent sheet (app/newagent.tsx)", async () => {
    const { useNewAgentAsked } = await import('@/app/newagent');
    const seen: (string | null)[] = [];
    const Probe = () => {
      seen.push(useNewAgentAsked());
      return null;
    };
    const { v } = setup();
    render(<Probe />);
    fireEvent.click(v.getByTestId('agents.new'));
    expect(seen.at(-1)).toBe(P);
  });

  it('the new agent sheet: ⏎ sends new with its fields; with my changes only when he has some and a worktree; a refusal shows in place', () => {
    const { store, cmds, v } = setup('new');
    expect(v.queryByTestId('agents.new.changes')).toBeNull();
    fireEvent.click(v.getByTestId('agents.new.worktree'));
    fireEvent.click(v.getByTestId('agents.new.changes'));
    fireEvent.change(v.getByTestId('agents.new.name'), { target: { value: 'cart' } });
    fireEvent.change(v.getByTestId('agents.new.brief'), { target: { value: 'fix the cart totals' } });
    fireEvent.keyDown(v.getByTestId('agents.new.brief'), { key: 'Enter' });
    expect(cmds).toContainEqual({ cmd: 'new', project: P, brief: 'fix the cart totals', name: 'cart', worktree: true, with_changes: true });
    act(() => {
      store.apply({ ev: 'error', project: P, cmd: 'new', text: 'cart exists already' });
    });
    expect(v.getByTestId('agents.new.error').textContent).toBe('cart exists already');
    // another command's refusal never lands in the sheet
    act(() => {
      store.apply({ ev: 'error', project: P, cmd: 'stop', text: 'other' });
    });
    expect(v.getByTestId('agents.new.error').textContent).toBe('cart exists already');
  });

  it('the sheet closes when the named agent appears', () => {
    const { store, v, done } = setup('new');
    fireEvent.change(v.getByTestId('agents.new.name'), { target: { value: 'cart' } });
    fireEvent.change(v.getByTestId('agents.new.brief'), { target: { value: 'fix it' } });
    fireEvent.click(v.getByTestId('agents.new.send'));
    act(() => {
      store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99'), ag('cart', { status: 'working' })] });
    });
    expect(done.length).toBeGreaterThan(0);
  });

  it("Rename…: the agent's sheet titled with its name, a taken name said before sending; model and reasoning from the row's values", () => {
    const { store, cmds, v } = setup();
    expect(v.getByTestId('agents.more.p99')).toBeTruthy();
    ask('rename');
    expect(v.getByTestId('agents.sheet.p99').querySelector('.b-sheet-head')?.textContent).toBe('p99');
    expect(v.getByTestId('agents.tune.p99').getAttribute('data-field')).toBe('name');
    const name = v.getByTestId('agents.rename.p99');
    fireEvent.change(name, { target: { value: 'main' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(v.getByTestId('agents.tune.p99').textContent).toContain("'main' is the project's own");
    expect(cmds.some((c) => c.cmd === 'rename')).toBe(false);
    fireEvent.change(name, { target: { value: 'perf' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(cmds).toContainEqual({ cmd: 'rename', project: P, agent: 'p99', to: 'perf' });
    // it waits for the hub: the field stays, saying so
    expect(v.getByTestId('agents.rename.p99.wait').textContent).toBe('renaming…');
    // refused: the hub's words in place, the field editable again, no 'renaming…'
    act(() => {
      store.apply({ ev: 'error', project: P, cmd: 'rename', text: 'invalid or taken name: perf' });
    });
    expect(v.getByTestId('agents.tune.p99.error').textContent).toBe('invalid or taken name: perf');
    expect(v.queryByTestId('agents.rename.p99.wait')).toBeNull();
    expect((v.getByTestId('agents.rename.p99') as HTMLInputElement).readOnly).toBe(false);
    expect((v.getByTestId('agents.rename.p99') as HTMLInputElement).value).toBe('perf');

    expect((v.getByTestId('agents.model.p99') as HTMLInputElement).value).toBe('openai/gpt-5');
    expect(v.getByTestId('agents.effort.p99.medium').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(v.getByTestId('agents.effort.p99.high'));
    expect(cmds).toContainEqual({ cmd: 'effort', project: P, agent: 'p99', effort: 'high' });
    fireEvent.change(v.getByTestId('agents.model.p99'), { target: { value: 'anthropic/claude-opus-4' } });
    fireEvent.click(v.getByTestId('agents.model.p99.set'));
    expect(cmds).toContainEqual({ cmd: 'model', project: P, agent: 'p99', model: 'anthropic/claude-opus-4' });
    act(() => {
      store.apply({ ev: 'error', project: P, cmd: 'model', text: 'no key for anthropic: /provider' });
    });
    expect(v.getByTestId('agents.tune.p99.error').textContent).toBe('no key for anthropic: /provider');
  });

  it('a rename that lands: renaming… until the agents event has the new name, then onRenamed with it', () => {
    const cmds: CoreCmd[] = [];
    const port: CorePort = { send: (c) => cmds.push(c), onEvent: () => () => undefined, onState: () => () => undefined, state: () => Promise.resolve('up') };
    const store = new Store(port);
    store.setCore('up');
    store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99')] });
    const renamed: string[] = [];
    const v = render(
      <StoreProvider store={store}>
        <RouterContext value={createRouter({ screen: 'bise' })}>
          <AgentSheet project={P} a={ag('p99')} field="name" onClose={() => undefined} onRenamed={(to) => renamed.push(to)} />
        </RouterContext>
      </StoreProvider>,
    );
    fireEvent.change(v.getByTestId('agents.rename.p99'), { target: { value: 'perf' } });
    fireEvent.keyDown(v.getByTestId('agents.rename.p99'), { key: 'Enter' });
    expect(cmds).toContainEqual({ cmd: 'rename', project: P, agent: 'p99', to: 'perf' });
    expect(renamed).toEqual([]);
    expect(v.getByTestId('agents.rename.p99.wait')).toBeTruthy();
    act(() => {
      store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('perf')] });
    });
    expect(renamed).toEqual(['perf']);
  });

  it("the model list is the hub's catalog: under each provider then aliases, the catalog's words as they come, the current one marked, its default roles; reasoning follows the picked model", () => {
    const { store, cmds, v } = setup();
    const ev = hub_ev.find((e) => e.ev === 'models');
    if (ev?.ev !== 'models') throw new Error('no models fixture');
    act(() => {
      store.apply({ ...ev, project: P });
      store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99', { model: 'anthropic/claude-opus-5-5', effort: 'high' })] });
    });
    ask('change-model');
    expect(v.getByTestId('agents.tune.p99').getAttribute('data-field')).toBe('model');
    const list = v.getByTestId('agents.models.p99');
    expect([...list.querySelectorAll('.ag-model-head')].map((h) => h.textContent)).toEqual(['Anthropic', 'Mistral', 'aliases']);
    const opus = v.getByTestId('agents.model.p99.pick.anthropic/claude-opus-5-5');
    expect(opus.getAttribute('aria-selected')).toBe('true');
    expect(opus.querySelector('.ag-model-mark .b-app-icon')).not.toBeNull();
    expect(opus.textContent).toContain('opus 5.5');
    expect(opus.textContent).toContain('1M');
    expect(opus.textContent).toContain('default for main and agents');
    expect(v.getByTestId('agents.model.p99.pick.mistral/devstral-medium-latest').textContent).toContain('128k · config.toml');
    expect(v.getByTestId('agents.model.p99.pick.opus').textContent).toContain('= anthropic/claude-opus-5-5');
    // opus 5.5 takes low, medium, high, max
    expect(v.getByTestId('agents.effort.p99.max')).toBeTruthy();
    // devstral has no reasoning setting: picked, it says so and offers none
    fireEvent.click(v.getByTestId('agents.model.p99.pick.mistral/devstral-medium-latest'));
    expect(cmds).toContainEqual({ cmd: 'model', project: P, agent: 'p99', model: 'mistral/devstral-medium-latest' });
    expect(v.queryByTestId('agents.effort.p99.high')).toBeNull();
    expect(v.getByTestId('agents.effort.p99.none').textContent).toBe('devstral medium has no reasoning setting');
    // refused: back to the model it runs
    act(() => {
      store.apply({ ev: 'error', project: P, cmd: 'model', text: 'no key for mistral yet: /provider' });
    });
    expect(v.getByTestId('agents.model.p99.pick.anthropic/claude-opus-5-5').getAttribute('aria-selected')).toBe('true');
    expect(v.getByTestId('agents.effort.p99.max')).toBeTruthy();
  });

  it("effort-table: the reasoning row is the model's own list, Opus 5.5's xhigh with its own hint", () => {
    const { store, cmds, v } = setup();
    const opus: Model = { id: 'anthropic/claude-opus-5-5', label: 'opus 5.5', provider: 'Anthropic', short: '1M', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high' };
    act(() => {
      store.apply({ ev: 'models', project: P, items: [opus] });
      store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99', { model: opus.id, effort: 'high' })] });
    });
    ask('change-model');
    expect([...v.getByTestId('agents.effort.p99').querySelectorAll('[role="tab"]')].map((e) => e.textContent)).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(v.getByTestId('agents.effort.p99.xhigh').getAttribute('data-tip')).toBe('deeper still');
    expect(v.getByTestId('agents.effort.p99.max').getAttribute('data-tip')).toBe('the hard stuff');
    fireEvent.click(v.getByTestId('agents.effort.p99.xhigh'));
    expect(cmds).toContainEqual({ cmd: 'effort', project: P, agent: 'p99', effort: 'xhigh' });
  });
});

describe('the model mark follows the hub (qa-flows a8758ee6)', () => {
  it('a model changed elsewhere (TUI /model) moves the mark, with or without a pick of his before', () => {
    const { store, cmds, v } = setup();
    const ev = hub_ev.find((e) => e.ev === 'models');
    if (ev?.ev !== 'models') throw new Error('no models fixture');
    const runs = (model: string) => {
      act(() => {
        store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99', { model })] });
      });
    };
    act(() => {
      store.apply({ ...ev, project: P });
    });
    runs('anthropic/claude-opus-5-5');
    ask('change-model');
    const on = (id: string) => v.getByTestId(`agents.model.p99.pick.${id}`).getAttribute('aria-selected');
    // no pick: the row moves, the mark follows
    runs('mistral/devstral-medium-latest');
    expect(on('mistral/devstral-medium-latest')).toBe('true');
    expect(on('anthropic/claude-opus-5-5')).toBe('false');
    // his pick, held until the row moves...
    fireEvent.click(v.getByTestId('agents.model.p99.pick.anthropic/claude-opus-5-5'));
    expect(cmds).toContainEqual({ cmd: 'model', project: P, agent: 'p99', model: 'anthropic/claude-opus-5-5' });
    expect(on('anthropic/claude-opus-5-5')).toBe('true');
    // ...then the TUI sets another one: the row wins
    runs('opus');
    expect(on('opus')).toBe('true');
    expect(on('anthropic/claude-opus-5-5')).toBe('false');
  });
});

describe('the catalog, pure', () => {
  it('groups, aliases resolved, efforts, default roles', () => {
    const ev = hub_ev.find((e) => e.ev === 'models');
    if (ev?.ev !== 'models') throw new Error('no models fixture');
    const ms = ev.items;
    expect(modelGroups(ms).map((g) => [g.head, g.rows.map((m) => m.id)])).toEqual([
      ['Anthropic', ['anthropic/claude-opus-5-5']],
      ['Mistral', ['mistral/devstral-medium-latest']],
      ['aliases', ['opus']],
    ]);
    expect(modelOf(ms, 'opus')?.id).toBe('anthropic/claude-opus-5-5');
    expect(effortsFor(ms, 'opus')).toEqual(['low', 'medium', 'high', 'max']);
    expect(effortsFor(ms, 'mistral/devstral-medium-latest')).toEqual([]);
    expect(effortsFor(ms, 'openai/unknown')).toEqual(['low', 'medium', 'high']);
    expect(defaultWords(ms[0] as Model)).toBe('default for main and agents');
    expect(defaultWords(ms[1] as Model)).toBe('');
  });

  it("readyGroups: a keyless provider's models leave the picker (BISE-294, the TUI /model rule); an alias follows its target", () => {
    const ms: Model[] = [
      { id: 'anthropic/claude-opus-5-5', label: 'opus 5.5', provider: 'Anthropic', short: '1M', provider_id: 'anthropic', key_ready: true },
      { id: 'mistral/devstral-medium-latest', label: 'devstral medium', provider: 'Mistral', short: '128k', provider_id: 'mistral', key_ready: false },
      // the hub puts the target's readiness on an alias's row too (emit.rs L5)
      { id: 'devstral', label: 'devstral', provider: '', short: '= mistral/devstral-medium-latest', alias_of: 'mistral/devstral-medium-latest', key_ready: false },
      { id: 'opus', label: 'opus', provider: '', short: '= anthropic/claude-opus-5-5', alias_of: 'anthropic/claude-opus-5-5', key_ready: true },
    ];
    // an undefined key_ready is not keyless: the hub only marks what it checked
    expect(readyGroups([{ id: 'x/y', label: 'y', provider: 'X', short: '' }])).toHaveLength(1);
    expect(readyGroups(ms).map((g) => [g.head, g.rows.map((m) => m.id)])).toEqual([
      ['Anthropic', ['anthropic/claude-opus-5-5']],
      ['aliases', ['opus']],
    ]);
  });
});


describe('L5: a model whose provider has no key yet (amb-kit 6078b20c)', () => {
  it("the sheet's pick of it opens settings · models and sends nothing; a ready model is sent at once", async () => {
    const { releaseHeld } = await import('@/settings');
    const cmds: CoreCmd[] = [];
    const port: CorePort = { send: (c) => cmds.push(c), onEvent: () => () => undefined, onState: () => () => undefined, state: () => Promise.resolve('up') };
    const store = new Store(port);
    store.setCore('up');
    store.apply({ ev: 'agents', project: P, agents: [ag('main'), ag('p99', { model: 'anthropic/claude-opus-5-5' })] });
    store.apply({
      ev: 'models',
      project: P,
      items: [
        { id: 'anthropic/claude-opus-5-5', label: 'opus 5.5', provider: 'Anthropic', short: '1M', provider_id: 'anthropic', key_ready: true },
        { id: 'mistral/devstral-medium-latest', label: 'devstral medium', provider: 'Mistral', short: '128k', provider_id: 'mistral', key_ready: false },
      ],
    });
    const router = createRouter({ screen: 'agents', project: P });
    const v = render(
      <StoreProvider store={store}>
        <RouterContext value={router}>
          <AgentSheet project={P} a={ag('p99', { model: 'anthropic/claude-opus-5-5' })} field="model" onClose={() => undefined} />
        </RouterContext>
      </StoreProvider>,
    );
    // BISE-294: a keyless provider's model is not in the list; a typed id still opens its setup
    expect(v.queryByTestId('agents.model.p99.pick.mistral/devstral-medium-latest')).toBeNull();
    fireEvent.change(v.getByTestId('agents.model.p99'), { target: { value: 'mistral/devstral-medium-latest' } });
    fireEvent.click(v.getByTestId('agents.model.p99.set'));
    expect(cmds.filter((c) => c.cmd === 'model'), 'nothing sent before the key').toEqual([]);
    expect(router.get()).toEqual({ screen: 'settings', page: 'models' });
    releaseHeld();
    fireEvent.click(v.getByTestId('agents.model.p99.pick.anthropic/claude-opus-5-5'));
    expect(cmds.filter((c) => c.cmd === 'model')).toEqual([{ cmd: 'model', project: P, agent: 'p99', model: 'anthropic/claude-opus-5-5' }]);
  });
});
