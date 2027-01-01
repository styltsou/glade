import type { AgentId } from "@/lib/assistantAgents";
import { cn } from "@/lib/utils";
import codex from "@/assets/agents/codex.svg";
import codexDark from "@/assets/agents/codex-dark.svg";
import claude from "@/assets/agents/claude.svg";
import opencode from "@/assets/agents/opencode.svg";
import opencodeDark from "@/assets/agents/opencode-dark.svg";
import antigravity from "@/assets/agents/antigravity.svg";

/** The makers' own files. Codex and OpenCode have a second one for dark backgrounds. */
const MARKS: Record<AgentId, { light: string; dark?: string }> = {
  codex: { light: codex, dark: codexDark },
  claude: { light: claude },
  opencode: { light: opencode, dark: opencodeDark },
  antigravity: { light: antigravity },
};

/** Each agent's mark, in its maker's colors. */
export function AgentIcon({ agent, className }: { agent: AgentId; className?: string }) {
  const { light, dark } = MARKS[agent];
  const size = cn("size-3.5 shrink-0 object-contain", className);
  return <>
    <img aria-hidden="true" alt="" src={light} className={cn(size, dark && "dark:hidden")} />
    {dark && <img aria-hidden="true" alt="" src={dark} className={cn(size, "hidden dark:block")} />}
  </>;
}
