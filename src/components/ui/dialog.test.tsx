import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

let host: HTMLDivElement;
let root: Root;

function Harness({ overlay, alert = false }: { overlay?: "scrim" | "dim"; alert?: boolean }) {
	const [open, setOpen] = useState(true);
	return (
		<>
			<header className="app-titlebar"><span id="title-bar" /></header>
			<div data-window-resize-handles><span id="resize-handle" /></div>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent overlay={overlay} aria-describedby={undefined}><DialogTitle>Example</DialogTitle></DialogContent>
			</Dialog>
			<AlertDialog open={alert}>
				<AlertDialogContent aria-describedby={undefined}><AlertDialogTitle>Sure?</AlertDialogTitle></AlertDialogContent>
			</AlertDialog>
		</>
	);
}

const show = async (ui: React.ReactNode) => {
	await act(async () => root.render(ui));
	// Radix starts listening for outside presses a tick after opening.
	await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const press = (target: Element) =>
	act(async () => {
		target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
		target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	});
const dialog = () => document.querySelector('[data-slot="dialog-content"]');
const marked = () => document.documentElement.hasAttribute("data-modal-open");

beforeEach(() => {
	(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

describe("modals and the title bar", () => {
	it("stays open when the window's frame is pressed, and closes on a press elsewhere", async () => {
		await show(<Harness />);
		await press(document.querySelector("#title-bar")!);
		await press(document.querySelector("#resize-handle")!);
		expect(dialog()).not.toBeNull();
		await press(document.body);
		expect(dialog()).toBeNull();
	});

	it("marks the document until the last modal closes", async () => {
		await show(<Harness alert />);
		expect(marked()).toBe(true);
		await show(<Harness />);
		expect(marked()).toBe(true);
		await press(document.body);
		expect(marked()).toBe(false);
	});

	it("leaves the title bar uncovered", async () => {
		await show(<Harness alert />);
		for (const slot of ["dialog-overlay", "alert-dialog-overlay"]) {
			const overlay = document.querySelector(`[data-slot="${slot}"]`)!;
			expect(overlay.classList.contains("top-(--titlebar-height)")).toBe(true);
			expect(overlay.classList.contains("inset-0")).toBe(false);
		}
	});

	it("holds the enter animation until the dialog has been painted", async () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
		await show(<Harness alert />);
		const parts = ["dialog-content", "dialog-overlay", "alert-dialog-content", "alert-dialog-overlay"]
			.map((slot) => document.querySelector<HTMLElement>(`[data-slot="${slot}"]`)!);
		const states = () => parts.map((part) => part.style.animationPlayState);
		expect(states()).toEqual(["paused", "paused", "paused", "paused"]);
		while (frames.length) act(() => frames.shift()!(0));
		expect(states()).toEqual(["", "", "", ""]);
		vi.unstubAllGlobals();
	});

	it("dims without blur, and still animates, with a dim overlay", async () => {
		await show(<Harness overlay="dim" />);
		const overlay = document.querySelector('[data-slot="dialog-overlay"]')!;
		expect(overlay.hasAttribute("data-dim")).toBe(true);
		expect(overlay.className).toContain("bg-black/10");
		expect(overlay.className).not.toContain("backdrop-blur");
		expect(overlay.className).toContain("animate-in");
		expect(dialog()!.className).toContain("animate-in");
	});
});
