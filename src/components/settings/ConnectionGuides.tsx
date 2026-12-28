'use client';

import { useSyncExternalStore } from 'react';
import { BookOpen, Copy } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { copyToClipboard } from '@/components/settings/copy-to-clipboard';
import { Button } from '@/components/ui/button';

const MCP_PATH = '/api/mcp';
const noSubscription = () => () => {};

/** The path on the server and the first paint, the whole address after it. */
const useMcpUrl = (): string =>
  useSyncExternalStore(
    noSubscription,
    () => `${window.location.origin}${MCP_PATH}`,
    () => MCP_PATH,
  );

type ClientGuide = {
  id: string;
  label: string;
  description: string;
  snippet: (url: string) => string;
};

const CLIENT_GUIDES: ClientGuide[] = [
  {
    id: 'claude',
    label: 'Claude',
    description:
      'En la configuración de Claude, abre Connectors, elige “Add custom connector” y pega la dirección y la llave.',
    snippet: (url) => `URL: ${url}\nAuthorization: Bearer <TU_LLAVE>`,
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    description:
      'En la configuración de ChatGPT, abre Connectors, activa “Developer Mode” y crea un conector con OAuth. No necesitas llave: entras con tu cuenta de MiCasa.',
    snippet: (url) => `MCP Server URL: ${url}\nAuthentication: OAuth`,
  },
  {
    id: 'chatgpt-key',
    label: 'ChatGPT con llave',
    description: 'Si prefieres no entrar con tu cuenta, usa una llave en el mismo conector.',
    snippet: (url) => `MCP Server URL: ${url}\nAccess token: <TU_LLAVE>`,
  },
  {
    id: 'cursor',
    label: 'Cursor',
    description: 'En la configuración de Cursor, abre MCP y agrega esto a tu archivo mcp.json.',
    snippet: (url) =>
      JSON.stringify(
        { mcpServers: { micasa: { url, headers: { Authorization: 'Bearer <TU_LLAVE>' } } } },
        null,
        2,
      ),
  },
  {
    id: 'grok',
    label: 'Grok',
    description: 'En la configuración del bot, agrega un conector MCP de tipo HTTP.',
    snippet: (url) => `URL: ${url}\nAuthorization: Bearer <TU_LLAVE>`,
  },
];

const CopyButton = ({ label, onCopy }: { label: string; onCopy: () => void }) => (
  <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={label} onClick={onCopy}>
    <Copy className="size-4" aria-hidden />
  </Button>
);

export function ConnectionGuides() {
  const mcpUrl = useMcpUrl();

  return (
    <GlassCard
      title="Cómo conectar un asistente"
      subtitle="Todos usan la misma dirección. Cambia <TU_LLAVE> por la que te damos al agregar la conexión."
      icon={BookOpen}
    >
      <div className="space-y-3">
        <GlassInset className="flex items-center gap-2 py-0 pr-1">
          <div className="min-w-0 flex-1 py-2">
            <p className="text-xs text-muted-foreground">Dirección de MiCasa</p>
            <p className="font-mono text-xs break-all text-foreground">{mcpUrl}</p>
          </div>
          <CopyButton
            label="Copiar la dirección de MiCasa"
            onCopy={() => void copyToClipboard(mcpUrl, 'Dirección copiada')}
          />
        </GlassInset>
        <div className="grid gap-3 md:grid-cols-2">
          {CLIENT_GUIDES.map((client) => (
            <GlassInset key={client.id} className="flex flex-col gap-1.5 pt-1 pr-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-foreground">{client.label}</h3>
                <CopyButton
                  label={`Copiar los datos para ${client.label}`}
                  onCopy={() => void copyToClipboard(client.snippet(mcpUrl), 'Datos copiados')}
                />
              </div>
              <p className="pr-2 text-xs leading-relaxed text-muted-foreground">{client.description}</p>
              <pre
                tabIndex={0}
                aria-label={`Datos para ${client.label}`}
                className="mt-auto mr-2 overflow-x-auto rounded-lg bg-muted/50 p-2 font-mono text-caption leading-relaxed text-muted-foreground"
              >
                {client.snippet(mcpUrl)}
              </pre>
            </GlassInset>
          ))}
        </div>
      </div>
    </GlassCard>
  );
}
