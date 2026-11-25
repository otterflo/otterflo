import { lazy, Suspense } from "react";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import type { BodyTrailingProps, FileBodyProps } from "./file-body";

/*
 * A Markdown file's page (W64–W66, W70a). Placeholder until the page editor lands: today's
 * read-only preview. The raw text ("source" mode) is the panel's plain text editor.
 */

// Loaded on first use: it brings react-markdown, which the rest of the app doesn't need up front.
const MarkdownPreview = lazy(() => import("./markdown-preview").then((module) => ({ default: module.MarkdownPreview })));

export function MarkdownBody({ value, review, reviewing }: FileBodyProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-7 pt-2 pb-24">
      <Suspense fallback={<div className="text-sm leading-[18px] whitespace-pre-wrap text-foreground">{value}</div>}>
        <MarkdownPreview text={value} hunks={reviewing ? (review?.hunks ?? []) : []} />
      </Suspense>
    </div>
  );
}

/** The file bar's control for a Markdown file. */
export function MarkdownTrailing({ mode, setMode, editable }: BodyTrailingProps) {
  if (!editable) return null;
  return (
    <Tabs value={mode} onValueChange={(value) => setMode(value as BodyTrailingProps["mode"])}>
      <TabsList>
        <TabsTrigger value="rich">Preview</TabsTrigger>
        <TabsTrigger value="source">Edit</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
