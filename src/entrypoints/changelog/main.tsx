import { createRoot } from "react-dom/client";
import changelogMarkdown from "../../../CHANGELOG.md?raw";
import { bootstrapAppearance } from "@/lib/appearance";
import { parseChangelog, type ChangelogBlock } from "@/lib/changelog";
import { PRODUCT_DISPLAY_NAME } from "@/lib/product-brand";
import "@/styles/globals.css";

const changelog = parseChangelog(changelogMarkdown);

function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) =>
    part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
      <code
        key={idx}
        className="mx-0.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground/90"
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function ChangelogBlocks({ blocks }: { blocks: ChangelogBlock[] }) {
  return (
    <div className="space-y-2.5 text-[14px] leading-[1.72] text-foreground/80">
      {blocks.map((block, index) =>
        block.type === "list" ? (
          <ul key={index} className="space-y-2">
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex} className="flex items-start gap-2.5">
                <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-primary/55" aria-hidden="true" />
                <span>{renderInlineCode(item)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>{renderInlineCode(block.text)}</p>
        ),
      )}
    </div>
  );
}

function ChangelogPage() {
  return (
    <div className="reader-scrollbar h-full w-full overflow-y-auto bg-background">
      <main className="mx-auto w-full max-w-[680px] px-6 py-12 sm:px-10 sm:py-16">
        <header className="border-b border-border/80 pb-6">
          <p className="text-[12px] font-medium tracking-[0.04em] text-muted-foreground">
            {PRODUCT_DISPLAY_NAME}
          </p>
          <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-foreground">
            {changelog.title || "更新日志"}
          </h1>
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            记录每一次阅读体验、订阅交互与稳定性的演进。
          </p>
        </header>
        <div className="divide-y divide-border/70">
          {changelog.releases.map((release, index) => (
            <section className="py-7" key={`${release.version}-${index}`}>
              <div className="mb-3 flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-primary">
                  v{release.version}
                </span>
                {index === 0 ? (
                  <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-foreground/80">
                    当前版本
                  </span>
                ) : null}
                {release.date ? (
                  <time
                    className="ml-auto text-[12px] tabular-nums text-muted-foreground"
                    dateTime={release.date}
                  >
                    {release.date}
                  </time>
                ) : null}
              </div>
              <ChangelogBlocks blocks={release.blocks} />
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}

document.documentElement.dataset.mode = "window";
bootstrapAppearance();

const root = document.getElementById("root");
if (!root) throw new Error("root element missing");
createRoot(root).render(<ChangelogPage />);
