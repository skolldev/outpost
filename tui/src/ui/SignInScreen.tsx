import { Box, Text } from 'ink';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { messageOf } from '../message-of.js';
import { Colored } from './color.js';
import { Prompt } from './Prompt.js';

interface UrlStepProps {
  readonly problem?: string;
  readonly onSubmit: (url: string, signal: AbortSignal) => Promise<void>;
}

export function UrlStep({ problem, onSubmit }: UrlStepProps) {
  const step = useStep(problem, onSubmit);
  return (
    <Step problem={step.problem} keys="Enter continues · Ctrl+C quits">
      <Text>Which Outpost do you want to watch? Enter the address you open in your browser.</Text>
      <Prompt label="URL" busy={step.busy} onSubmit={step.submit} />
    </Step>
  );
}

interface TokenStepProps {
  readonly installation: string;
  readonly problem?: string;
  readonly onSubmit: (token: string, signal: AbortSignal) => Promise<void>;
  readonly onOpenTokenPage: (url: string) => void;
  readonly onBack: () => void;
}

export function TokenStep({
  installation,
  problem,
  onSubmit,
  onOpenTokenPage,
  onBack,
}: TokenStepProps) {
  const step = useStep(problem, onSubmit);
  const tokenPage = `${installation}/settings/api-tokens?preset=tui`;
  return (
    <Step
      problem={step.problem}
      keys="Enter on an empty line opens the page · Esc changes the URL · Ctrl+C quits"
    >
      <Text>
        Paste an API Token. Press Enter to open the page that creates one, with the Outpost TUI
        preset chosen:
      </Text>
      <Colored color="cyan">{tokenPage}</Colored>
      <Prompt
        label="API Token"
        secret
        busy={step.busy}
        onSubmit={(token) => (token ? step.submit(token) : onOpenTokenPage(tokenPage))}
        onEscape={onBack}
      />
    </Step>
  );
}

function Step({
  problem,
  keys,
  children,
}: {
  readonly problem?: string;
  readonly keys: string;
  readonly children: ReactNode;
}) {
  return (
    <Box flexDirection="column" gap={1} paddingX={1}>
      <Text bold>Sign in to Outpost</Text>
      {problem ? <Colored color="red">{problem}</Colored> : null}
      {children}
      <Colored color="gray">{keys}</Colored>
    </Box>
  );
}

function useStep(
  initialProblem: string | undefined,
  onSubmit: (value: string, signal: AbortSignal) => Promise<void>,
) {
  const [problem, setProblem] = useState(initialProblem);
  const [busy, setBusy] = useState(false);
  const left = useRef<AbortController>(null);

  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  const submit = (value: string) => {
    const signal = left.current?.signal;
    if (!signal) {
      return;
    }
    setBusy(true);
    setProblem(undefined);
    onSubmit(value, signal).catch((error: unknown) => {
      if (!signal.aborted) {
        setProblem(messageOf(error));
        setBusy(false);
      }
    });
  };
  return { problem, busy, submit };
}
