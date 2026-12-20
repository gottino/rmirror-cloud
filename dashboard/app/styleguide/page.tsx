import type { Metadata } from 'next';
import { Download, Plug } from 'lucide-react';
import tokens from '@/design/tokens.json';
import { Badge, Button, Card, CardDescription, CardInset, CardTitle, Input, PageHeader } from '@/components/ui';
import { ModalDemo } from './ModalDemo';

export const metadata: Metadata = {
  title: 'Styleguide · rMirror',
  robots: { index: false, follow: false },
};

type Token = { name: string; value: string; usage: string };

// The palette by role: the token that plays each part, in the words the design uses.
const ROLES: { role: string; token: string }[] = [
  { role: 'Ink', token: 'foreground' },
  { role: 'Soft', token: 'muted-foreground' },
  { role: 'Paper', token: 'background' },
  { role: 'Chrome', token: 'muted' },
  { role: 'Raised', token: 'card' },
  { role: 'Line', token: 'border' },
  { role: 'Sent', token: 'status-sent' },
  { role: 'Wait', token: 'status-wait' },
];

function Section({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-h2 text-foreground">{title}</h2>
        {intro && <p className="text-body-sm text-muted-foreground">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Swatch({ token, role }: { token: Token; role: string }) {
  return (
    <div className="flex gap-3">
      <div
        className="h-12 w-12 shrink-0 rounded-control border border-border"
        style={{ background: `var(--${token.name})` }}
      />
      <div className="min-w-0">
        <p className="text-body-sm font-semibold text-foreground">
          {role} <span className="font-mono font-normal text-muted-foreground">{token.name}</span>
        </p>
        <p className="font-mono text-caption text-muted-foreground">{token.value}</p>
        <p className="text-caption text-muted-foreground">{token.usage}</p>
      </div>
    </div>
  );
}

function Demo({ name, rule, children }: { name: string; rule: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-h3 text-foreground">{name}</h3>
        <p className="text-body-sm text-muted-foreground">{rule}</p>
      </div>
      {children}
    </div>
  );
}

export default function StyleguidePage() {
  const styles = tokens.type.groups.flatMap((group) => group.styles);
  const headings = new Set((tokens.type.groups.find((group) => group.name === 'Headings')?.styles ?? []).map((s) => s.name));
  const swatches = ROLES.flatMap(({ role, token }) => {
    const found = (tokens.color.tokens as Token[]).find((t) => t.name === token);
    return found ? [{ role, token: found }] : [];
  });

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        className="px-6 py-4"
        title="Styleguide"
        subtitle="Every token and shared component. Source: design/tokens.json and components/ui."
      />
      <main className="mx-auto max-w-5xl space-y-12 px-6 py-12">
        <Section title="Colour" intro="Ink on paper, with two status colours. Use the token, never the hex.">
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            {swatches.map(({ role, token }) => (
              <Swatch key={role} role={role} token={token} />
            ))}
          </div>
        </Section>

        <Section title="Type" intro="Two faces: the display face (font-display) for headings, the sans for text. These styles only; nothing below 12px; sentence case, never upper case.">
          <Card className="space-y-5">
            {styles.map((style) => (
              <div key={style.name} className="grid gap-1 md:grid-cols-[10rem_1fr] md:items-baseline">
                <p className="font-mono text-caption text-muted-foreground">
                  text-{style.name} · {style.fontSize}
                </p>
                <p
                  className={style.name === 'mono' ? 'font-mono' : headings.has(style.name) ? 'font-display' : undefined}
                  style={{
                    fontSize: style.fontSize,
                    lineHeight: style.lineHeight,
                    fontWeight: style.fontWeight,
                    letterSpacing: 'letterSpacing' in style ? style.letterSpacing : undefined,
                  }}
                >
                  {style.sample}
                </p>
              </div>
            ))}
          </Card>
        </Section>

        <Section title="Spacing" intro="Tailwind's own steps (p-4, gap-6, …) are these values.">
          <Card className="space-y-3">
            {tokens.spacing.tokens.map((token) => (
              <div key={token.name} className="flex items-center gap-4">
                <p className="w-32 shrink-0 font-mono text-caption text-muted-foreground">
                  {token.name} · {token.value}
                </p>
                <div className="h-3 rounded-tile bg-primary" style={{ width: token.value }} />
                <p className="text-caption text-muted-foreground">{token.usage}</p>
              </div>
            ))}
          </Card>
        </Section>

        <Section title="Radius and shadow" intro="rounded-tile, rounded-control, rounded-card. Cards have no shadow; only what floats does: shadow-raised for menus, shadow-modal for dialogs.">
          <div className="grid gap-6 md:grid-cols-4">
            {tokens.radius.tokens.map((token) => (
              <div key={token.name} className="space-y-2">
                <div className="h-16 border border-input bg-card" style={{ borderRadius: `var(--${token.name})` }} />
                <p className="font-mono text-caption text-muted-foreground">
                  {token.name} · {token.value}
                </p>
              </div>
            ))}
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {tokens.shadow.tokens.filter((token) => token.name !== 'shadow-sm').map((token) => (
              <div key={token.name} className="space-y-2">
                <div className="h-16 rounded-card bg-card" style={{ boxShadow: `var(--${token.name})` }} />
                <p className="font-mono text-caption text-muted-foreground">{token.name}</p>
                <p className="text-caption text-muted-foreground">{token.usage}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Components" intro="Import from @/components/ui. Tab through this section to see the focus ring.">
          <div className="space-y-10">
            <Demo name="Button" rule="One primary per screen. Danger only inside a confirmation, after a ghost Cancel.">
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="primary">
                  <Plug /> Connect Notion
                </Button>
                <Button>
                  <Download /> Download my data
                </Button>
                <Button variant="ghost">Cancel</Button>
                <Button variant="danger">Delete notebook</Button>
                <Button variant="danger-soft">Disconnect</Button>
                <Button variant="primary" disabled>
                  Disabled
                </Button>
                <Button size="sm">Small</Button>
                <Button variant="primary" size="lg">
                  Large
                </Button>
              </div>
            </Demo>

            <Demo name="Badge" rule="Always a word, never colour alone. Terracotta means a problem; warning is neutral.">
              <div className="flex flex-wrap items-center gap-3">
                <Badge tone="success" dot>Completed</Badge>
                <Badge tone="warning" dot>Transcribing</Badge>
                <Badge tone="danger" dot>Failed</Badge>
                <Badge tone="neutral" dot>Not synced</Badge>
                <Badge tone="success" solid>Active</Badge>
                <Badge tone="warning" solid>Coming soon</Badge>
                <Badge tone="brand" solid>Beta</Badge>
                <Badge tone="brand">Invited</Badge>
                <Badge tone="neutral" solid>Free</Badge>
                <Badge tone="danger" solid>Overdue</Badge>
              </div>
            </Demo>

            <Demo name="Card" rule="One self-contained topic. A card inside a card is an inset.">
              <Card className="max-w-md">
                <CardTitle>Data export</CardTitle>
                <CardDescription>
                  Download a ZIP file containing all your notebooks as PDFs and transcribed text files.
                </CardDescription>
                <CardInset className="mt-4">
                  <p className="text-label text-muted-foreground">Monthly quota</p>
                  <p className="text-body-sm">7 / 30 pages used</p>
                </CardInset>
              </Card>
            </Demo>

            <Demo name="Input" rule="A visible label on every field. Errors say how to fix it.">
              <div className="grid max-w-3xl gap-6 md:grid-cols-3">
                <Input label="Search" placeholder="Search notebooks and content…" help="Searches titles and transcribed text." />
                <Input label="Vault path" defaultValue="/Notes/" error="Enter a folder name without slashes." />
                <Input label="Email" defaultValue="ink.master@remarkable.fan" disabled />
              </div>
            </Demo>

            <Demo name="Modal" rule="One decision. Focus moves in, stays in, and returns to the trigger.">
              <ModalDemo />
            </Demo>

            <Demo name="PageHeader" rule="Title, one line of description, at most one action. See the top of this page.">
              <div className="overflow-hidden rounded-card border border-border">
                <PageHeader
                  className="px-6 py-4"
                  title="Integrations"
                  subtitle="Connect your rMirror notebooks and todos to external services"
                  action={<Button>Sync now</Button>}
                />
              </div>
            </Demo>
          </div>
        </Section>
      </main>
    </div>
  );
}
