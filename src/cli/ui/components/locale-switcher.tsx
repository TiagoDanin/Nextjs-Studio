"use client";

/**
 * @context  UI component — locale switcher at src/cli/ui/components/locale-switcher.tsx
 * @does     Renders inline tabs for switching between locale variants and creating new ones
 * @depends  @/components/ui/toast, lucide-react
 * @do       Reuse this from any editor that edits one locale at a time (MDX, JSON sheet, JSON form)
 * @dont     Put locale detection or file naming logic here — that belongs in locale-parser.ts
 *           and the server actions; this component only reports the user's choice
 */

import { useState, useTransition } from "react";
import { Plus, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/toast";
import { DEFAULT_LOCALE_LABEL } from "@/lib/locale";

const LOCALE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

interface Props {
  /** Locale codes to show as tabs; `DEFAULT_LOCALE_LABEL` for the unsuffixed one. */
  locales: string[];
  current: string;
  onSelect: (locale: string) => void;
  /** Omit to render a read-only switcher with no "add variant" affordance. */
  onCreate?: (locale: string) => Promise<{ success: boolean; error?: string }>;
  /** Called after `onCreate` reports success, with the newly created locale. */
  onCreated?: (locale: string) => void;
}

/**
 * Normalizes what the user typed into a locale code: `pt-br` and `PT-BR` are
 * both the `pt-BR` a filename suffix has to spell.
 */
function normalizeLocale(input: string): string {
  const [language, region] = input.trim().split("-");
  const base = language.toLowerCase();
  return region ? `${base}-${region.toUpperCase()}` : base;
}

export function LocaleSwitcher({ locales, current, onSelect, onCreate, onCreated }: Props) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, startTransition] = useTransition();

  const handleCreate = () => {
    if (!onCreate) return;
    const code = normalizeLocale(draft);
    if (!LOCALE_PATTERN.test(code)) {
      toast("Use a locale like 'pt' or 'pt-BR'", "error");
      return;
    }
    if (locales.includes(code)) {
      toast("Variant already exists", "error");
      return;
    }
    startTransition(async () => {
      const result = await onCreate(code);
      if (!result.success) {
        toast(result.error ?? "Failed to create variant", "error");
        return;
      }
      toast(`Created ${code.toUpperCase()} variant`, "success");
      setAdding(false);
      setDraft("");
      onCreated?.(code);
    });
  };

  const showTabs = locales.length > 1;
  if (!showTabs && !adding) {
    // Nothing to switch between and no way to add: the control has no purpose.
    if (!onCreate) return null;
    return (
      <button
        onClick={() => setAdding(true)}
        className="flex items-center gap-1 rounded-md border border-dashed border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:border-foreground/40 hover:text-foreground"
        title="Add locale variant"
      >
        <Plus className="h-3 w-3" />
        Locale
      </button>
    );
  }

  return (
    <div
      role="tablist"
      aria-label="Locale variants"
      className="flex items-center gap-0.5 rounded-md border border-border/60 bg-background/40 p-0.5"
    >
      {locales.map((locale) => {
        const isActive = current === locale;
        const label = locale === DEFAULT_LOCALE_LABEL ? "Default" : locale.toUpperCase();
        return (
          <button
            key={locale}
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelect(locale)}
            className={cn(
              "rounded px-2 py-0.5 text-[11px] font-medium tracking-wide transition-colors",
              isActive
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
            )}
          >
            {label}
          </button>
        );
      })}
      {onCreate &&
        (adding ? (
          <div className="flex items-center gap-0.5">
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreate();
                if (e.key === "Escape") {
                  setAdding(false);
                  setDraft("");
                }
              }}
              placeholder="pt"
              className="h-5 w-12 rounded bg-background px-1.5 text-[11px] outline-none ring-1 ring-border focus:ring-foreground/40"
              disabled={pending}
            />
            <button
              onClick={handleCreate}
              disabled={pending}
              className="flex h-5 w-5 items-center justify-center rounded text-foreground/70 hover:bg-foreground/5 hover:text-foreground disabled:opacity-50"
              title="Create variant"
            >
              <Check className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => setAdding(true)}
            className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
            title="Add locale variant"
          >
            <Plus className="h-3 w-3" />
          </button>
        ))}
    </div>
  );
}
