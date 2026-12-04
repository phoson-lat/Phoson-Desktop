/**
 * Diálogo de alta de un servidor MCP del proyecto (`.phoson/mcps.json`).
 *
 * Formulario autocontenido (nombre, transporte stdio/sse/http, comando+args o
 * URL, variables de entorno y cabeceras opcionales). El servidor nace **sin
 * aprobar**: la pantalla lo muestra como pendiente hasta que el usuario lo
 * aprueba explícitamente. Los valores de `env`/`headers` viajan en claro al
 * sidecar y se guardan en el fichero del proyecto; el sidecar nunca los
 * devuelve (solo sus nombres).
 */

import { Loader2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { parseHeaders, parsePairs, splitArgs } from "@/lib/mcp-catalog";

interface ProjectMcpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Guarda el servidor. Debe lanzar si falla: el diálogo se mantiene abierto
   * para que el usuario corrija (el padre muestra el toast de error).
   */
  onSave: (name: string, server: Record<string, unknown>) => Promise<void>;
}

const TRANSPORTS = ["stdio", "sse", "http"] as const;

export function ProjectMcpDialog({ open, onOpenChange, onSave }: ProjectMcpDialogProps) {
  const { t } = useTranslation("projectAdmin");
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<string>("stdio");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [env, setEnv] = useState("");
  const [headers, setHeaders] = useState("");
  const [saving, setSaving] = useState(false);

  // Formulario limpio en cada apertura.
  useEffect(() => {
    if (!open) return;
    setName("");
    setTransport("stdio");
    setCommand("");
    setArgs("");
    setUrl("");
    setEnabled(true);
    setEnv("");
    setHeaders("");
  }, [open]);

  const remote = transport !== "stdio";

  const submit = async () => {
    if (!name.trim()) {
      toast.error(t("mcpNameRequired"));
      return;
    }
    if (remote && !url.trim()) {
      toast.error(t("mcpUrlRequired"));
      return;
    }
    if (!remote && !command.trim()) {
      toast.error(t("mcpCommandRequired"));
      return;
    }
    const server: Record<string, unknown> = {
      transport,
      command: remote ? "" : command.trim(),
      args: remote ? [] : splitArgs(args),
      url: remote ? url.trim() : "",
      enabled,
      env: parsePairs(env, "="),
      headers: remote ? parseHeaders(headers) : {},
    };
    setSaving(true);
    try {
      await onSave(name.trim(), server);
      onOpenChange(false);
    } catch {
      /* el padre ya informó el error; el diálogo queda abierto */
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("addMcpTitle")}</DialogTitle>
          <DialogDescription>{t("addMcpHint")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="mcp-name" className="text-xs text-muted-foreground">
              {t("mcpName")}
            </Label>
            <Input
              id="mcp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("mcpNamePlaceholder")}
              className="h-8 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{t("transport")}</Label>
            <Select value={transport} onValueChange={setTransport}>
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TRANSPORTS.map((tr) => (
                  <SelectItem key={tr} value={tr} className="text-xs">
                    {tr}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {remote ? (
            <div className="space-y-1.5">
              <Label htmlFor="mcp-url" className="text-xs text-muted-foreground">
                {t("url")}
              </Label>
              <Input
                id="mcp-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.test/mcp"
                className="h-8 font-mono text-xs"
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-command" className="text-xs text-muted-foreground">
                  {t("command")}
                </Label>
                <Input
                  id="mcp-command"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="npx"
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-args" className="text-xs text-muted-foreground">
                  {t("args")}
                </Label>
                <Input
                  id="mcp-args"
                  value={args}
                  onChange={(e) => setArgs(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-filesystem ."
                  className="h-8 font-mono text-xs"
                />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="mcp-env" className="text-xs text-muted-foreground">
              {t("mcpEnv")}
            </Label>
            <Textarea
              id="mcp-env"
              value={env}
              onChange={(e) => setEnv(e.target.value)}
              placeholder={"TOKEN=…"}
              rows={2}
              className="font-mono text-xs"
            />
            <p className="text-[0.65rem] text-muted-foreground">{t("mcpEnvHint")}</p>
          </div>

          {remote && (
            <div className="space-y-1.5">
              <Label htmlFor="mcp-headers" className="text-xs text-muted-foreground">
                {t("mcpHeaders")}
              </Label>
              <Textarea
                id="mcp-headers"
                value={headers}
                onChange={(e) => setHeaders(e.target.value)}
                placeholder={"Authorization: Bearer …"}
                rows={2}
                className="font-mono text-xs"
              />
              <p className="text-[0.65rem] text-muted-foreground">{t("mcpHeadersHint")}</p>
            </div>
          )}

          <div className="flex items-center justify-between">
            <Label htmlFor="mcp-enabled" className="text-xs text-muted-foreground">
              {t("enabled")}
            </Label>
            <Switch id="mcp-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            className="bg-violet text-white hover:bg-violet/90"
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Plus className="size-3.5" />
            )}
            <span className="ml-1">{t("addMcp")}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}