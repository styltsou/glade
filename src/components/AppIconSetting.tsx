import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ToggleGroup } from "radix-ui";
import { Row } from "@/components/SettingsParts";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import lightIcon from "../../assets/icon/white/128.png";
import darkIcon from "../../assets/icon/black/128.png";

type AppIcon = "light" | "dark";
interface AppIconStatus {
  icon: AppIcon;
  /** Where the icon shows on this installation (src-tauri/src/app_icon). */
  support: "launcher" | "window" | "none";
}

const ICONS: { id: AppIcon; label: string; image: string }[] = [
  { id: "light", label: "Light", image: lightIcon },
  { id: "dark", label: "Dark", image: darkIcon },
];

const WHERE: Record<AppIconStatus["support"], string> = {
  launcher: "Changes Glade's icon in the Dock and the app grid.",
  window: "Changes the taskbar icon while Glade is open. Pinned and Start menu shortcuts keep the light icon.",
  none: "This installation of Glade can't change its icon.",
};

/** Settings → Appearance → App icon. The choice is kept by Rust, which needs it before any window loads. */
export function AppIconSetting() {
  const [status, setStatus] = useState<AppIconStatus>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    invoke<AppIconStatus>("app_icon_status").then((s) => live && setStatus(s), () => {});
    return () => { live = false; };
  }, []);

  const pick = async (icon: AppIcon) => {
    if (!status || icon === status.icon) return;
    setFailed(false);
    setStatus({ ...status, icon }); // shown at once; Rust's answer replaces it
    try {
      setStatus(await invoke<AppIconStatus>("set_app_icon", { icon }));
    } catch {
      setStatus(status);
      setFailed(true);
    }
  };

  return (
    <Row
      label="App icon"
      hint={failed ? <span role="alert" className="text-destructive">Glade couldn't change its icon.</span> : status && WHERE[status.support]}
    >
      <ToggleGroup.Root
        type="single"
        aria-label="App icon"
        value={status?.icon ?? "light"}
        // Clicking the picked icon would clear it; keep it picked.
        onValueChange={(v) => v && void pick(v as AppIcon)}
        disabled={!status || status.support === "none"}
        className="flex gap-2"
      >
        {ICONS.map((o) => (
          <Tip key={o.id} label={o.label}><ToggleGroup.Item
            value={o.id}
            aria-label={o.label}
            className={cn(
              "size-11 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              "disabled:pointer-events-none disabled:opacity-50",
              // Not `data-state`, which the tooltip takes for its own.
              "aria-checked:ring-2 aria-checked:ring-primary",
            )}
          >
            <img src={o.image} alt="" draggable={false} className="size-full" />
          </ToggleGroup.Item></Tip>
        ))}
      </ToggleGroup.Root>
    </Row>
  );
}
