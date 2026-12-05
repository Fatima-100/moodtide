import React, { useState } from 'react';
import {
  Badge,
  BreathingOrb,
  Button,
  Card,
  Chip,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  ReasonChip,
  Skeleton,
  SkeletonCard,
  Toast,
  UndoToast,
} from '../components/ui';
import { MOOD_KEYS, MOOD_META } from '../lib/mood';

/** Hidden /ui showcase page (tasks B7 & B54) showing all design system components in dark and light preview. */
export const UiShowcasePage: React.FC = () => {
  const [dark, setDark] = useState(true);
  const [selectedChip, setSelectedChip] = useState<string>('calm');
  const [modalOpen, setModalOpen] = useState(false);
  const [toastOpen, setToastOpen] = useState(true);
  const [undoOpen, setUndoOpen] = useState(false);

  return (
    <div className={dark ? 'min-h-screen bg-zinc-950 text-zinc-100 p-6 sm:p-10' : 'min-h-screen bg-zinc-100 text-zinc-900 p-6 sm:p-10'}>
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">MoodTide UI Design System</h1>
            <p className="text-sm opacity-70">Hidden preview page (/ui) — Task B7</p>
          </div>
          <Button variant="secondary" onClick={() => setDark((d) => !d)}>
            Switch to {dark ? 'Light' : 'Dark'}
          </Button>
        </div>

        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Buttons</h2>
          <div className="flex flex-wrap gap-3">
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Mood Chips & Badges</h2>
          <div className="flex flex-wrap gap-2">
            {MOOD_KEYS.map((m) => (
              <Chip key={m} selected={selectedChip === m} onClick={() => setSelectedChip(m)}>
                <span className={`h-2 w-2 rounded-full ${MOOD_META[m].dot}`} />
                {MOOD_META[m].label}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone="neutral">Neutral</Badge>
            <Badge tone="teal">Premium</Badge>
            <Badge tone="amber">Pending</Badge>
            <Badge tone="rose">Limit Reached</Badge>
            <Badge tone="indigo">Creator</Badge>
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Inputs & Skeletons</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Track title" placeholder="Enter track title" />
            <Input label="With error" defaultValue="" error="This field is required" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-12 w-full" />
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Modal & Toast</h2>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setModalOpen(true)}>Open Modal</Button>
            <Button variant="secondary" onClick={() => setToastOpen(true)}>Show Toast</Button>
          </div>
          <Toast open={toastOpen} tone="success" message="Saved changes to your mood profile." onClose={() => setToastOpen(false)} durationMs={0} />
          <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Example Modal">
            <p className="mb-4 text-sm text-zinc-300">Press Escape or click outside to close.</p>
            <Button onClick={() => setModalOpen(false)}>Got it</Button>
          </Modal>
        </Card>

        <GlassCard glow className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold">Calm Tide v2 (B54)</h2>
              <p className="text-xs opacity-75">Mood-reactive orb, glass surface, reason chips, skeleton cards, and 5s undo toast.</p>
            </div>
            <BreathingOrb mood={selectedChip} size="md" label={`Breathing orb for ${selectedChip}`} />
          </div>
          <div className="flex flex-wrap gap-2">
            <ReasonChip text="Because you like Ghazal" />
            <ReasonChip text="Try something new" exploration />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SkeletonCard lines={3} />
            <EmptyState
              title="Nothing played yet"
              body="Tap a mood pill above to shape your next queue."
              actionLabel="Trigger Undo Toast"
              onAction={() => setUndoOpen(true)}
            />
          </div>
          <UndoToast
            open={undoOpen}
            message="Skipped track."
            onUndo={() => setUndoOpen(false)}
            onDismiss={() => setUndoOpen(false)}
          />
        </GlassCard>
      </div>
    </div>
  );
};
