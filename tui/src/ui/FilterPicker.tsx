import { Box, Text, useInput } from 'ink';
import { useEffect, useEffectEvent, useState } from 'react';
import { EVERYTHING, type Filter } from '../filter.js';
import { messageOf } from '../message-of.js';
import { onOneLine } from '../terminal-text.js';
import { TokenRefused, type Project, type TuiApi } from '../tui-api.js';
import { Colored } from './color.js';
import { firstVisible } from './issue-list.js';

interface FilterPickerProps {
  readonly api: TuiApi;
  readonly projects: readonly Project[];
  readonly filter: Filter;
  readonly rows: number;
  readonly onApply: (filter: Filter) => void;
  readonly onCancel: () => void;
  readonly onTokenRefused: (reason: string) => void;
}

type Choice =
  | { readonly kind: 'project'; readonly project: Project }
  | { readonly kind: 'environment'; readonly name: string };

type Line = Choice | { readonly kind: 'heading'; readonly text: string };

interface Offer {
  readonly names: readonly string[];
  readonly problem?: string;
}

export function FilterPicker({
  api,
  projects,
  filter,
  rows,
  onApply,
  onCancel,
  onTokenRefused,
}: FilterPickerProps) {
  const [draft, setDraft] = useState(filter);
  const [offer, setOffer] = useState<Offer>();
  const [prunes, setPrunes] = useState(false);
  const [applies, setApplies] = useState(false);
  const [at, setAt] = useState(0);

  const settle = useEffectEvent((next: Offer) => {
    const environments =
      prunes && !next.problem
        ? draft.environments.filter((name) => next.names.includes(name))
        : draft.environments;
    const settled = { ...draft, environments };
    setOffer(next);
    setDraft(settled);
    if (applies) {
      onApply(settled);
    }
  });

  const fail = useEffectEvent((error: unknown) => {
    if (error instanceof TokenRefused) {
      onTokenRefused(error.message);
    } else {
      settle({ names: [], problem: messageOf(error) });
    }
  });

  const projectIds = JSON.stringify(draft.projects.map(({ id }) => id).sort((a, b) => a - b));
  useEffect(() => {
    const left = new AbortController();
    api.environments(JSON.parse(projectIds) as number[], left.signal).then(
      ({ shared }) => {
        if (!left.signal.aborted) {
          settle({ names: shared });
        }
      },
      (error: unknown) => {
        if (!left.signal.aborted) {
          fail(error);
        }
      },
    );
    return () => left.abort();
  }, [api, projectIds]);

  const environments = [...new Set([...(offer?.names ?? []), ...draft.environments])].sort();
  const choices: readonly Choice[] = [
    ...projects.map((project): Choice => ({ kind: 'project', project })),
    ...environments.map((name): Choice => ({ kind: 'environment', name })),
  ];
  const selected = choices[Math.min(at, choices.length - 1)];

  const changeProjects = (next: Filter) => {
    setOffer(undefined);
    setPrunes(true);
    setDraft(next);
  };

  const toggle = (choice: Choice) => {
    if (choice.kind === 'environment') {
      setDraft({ ...draft, environments: toggled(draft.environments, choice.name) });
      return;
    }
    const { id, name } = choice.project;
    const others = draft.projects.filter((project) => project.id !== id);
    const wasPicked = others.length < draft.projects.length;
    changeProjects({ ...draft, projects: wasPicked ? others : [...others, { id, name }] });
  };

  useInput(
    (input, key) => {
      if (key.ctrl || key.meta) {
        return;
      }
      if (key.escape) {
        onCancel();
      } else if (key.return) {
        if (offer) {
          onApply(draft);
        } else {
          setApplies(true);
        }
      } else if (key.downArrow || input === 'j') {
        setAt(Math.min(at + 1, choices.length - 1));
      } else if (key.upArrow || input === 'k') {
        setAt(Math.max(0, Math.min(at, choices.length - 1) - 1));
      } else if (input === ' ' && selected) {
        toggle(selected);
      } else if (input === 'x') {
        if (draft.projects.length) {
          changeProjects(EVERYTHING);
        } else {
          setDraft(EVERYTHING);
        }
      }
    },
    { isActive: !applies },
  );

  const lines: readonly Line[] = [
    { kind: 'heading', text: 'Projects (none selected shows every Project)' },
    ...choices.filter(({ kind }) => kind === 'project'),
    { kind: 'heading', text: environmentsHeading(offer, environments.length) },
    ...choices.filter(({ kind }) => kind === 'environment'),
  ];
  const first = firstVisible(selected ? lines.indexOf(selected) : 0, lines.length, rows);
  return (
    <Box flexDirection="column" flexShrink={0} height={rows} overflow="hidden">
      {lines.slice(first, first + rows).map((line) =>
        line.kind === 'heading' ? (
          <Box key={line.text} flexShrink={0} height={1}>
            <Text bold wrap="truncate">
              {line.text}
            </Text>
          </Box>
        ) : (
          <ChoiceRow
            key={line.kind === 'project' ? line.project.id : `environment ${line.name}`}
            name={line.kind === 'project' ? line.project.name : line.name}
            picked={
              line.kind === 'project'
                ? draft.projects.some(({ id }) => id === line.project.id)
                : draft.environments.includes(line.name)
            }
            selected={line === selected}
          />
        ),
      )}
    </Box>
  );
}

function ChoiceRow({
  name,
  picked,
  selected,
}: {
  readonly name: string;
  readonly picked: boolean;
  readonly selected: boolean;
}) {
  return (
    <Box flexShrink={0} height={1} gap={1}>
      <Text bold={selected}>{selected ? '›' : ' '}</Text>
      <Colored color={picked ? 'green' : 'gray'}>{picked ? '[x]' : '[ ]'}</Colored>
      <Text bold={selected} inverse={selected} wrap="truncate">
        {onOneLine(name)}
      </Text>
    </Box>
  );
}

function environmentsHeading(offer: Offer | undefined, count: number): string {
  if (!offer) {
    return 'Environments (loading…)';
  }
  if (offer.problem) {
    return `Environments (could not be loaded: ${offer.problem})`;
  }
  return count ? 'Environments' : 'Environments (no name is shared by these Projects)';
}

function toggled(names: readonly string[], name: string): readonly string[] {
  return names.includes(name) ? names.filter((other) => other !== name) : [...names, name];
}
