function listAtPointer(editorElement: HTMLElement, event: MouseEvent): Element | undefined {
	if (!(event.target instanceof Element) || !editorElement.contains(event.target)) return;
	const list = event.target.closest("ul, ol");
	if (list && !editorElement.contains(list)) return;
	if (!list && event.target !== editorElement) return;
	// Innermost list under the pointer wins (document order puts it last).
	// Margin hovers are forwarded to the editor root, so use their Y coordinate
	// to find the list even when the event target has no list ancestor.
	const lists = list
		? [list, ...Array.from(list.querySelectorAll("ul, ol"))]
		: Array.from(editorElement.querySelectorAll("ul, ol"));
	for (let i = lists.length - 1; i >= 0; i--) {
		const rect = lists[i].getBoundingClientRect();
		if (event.clientY >= rect.top && event.clientY < rect.bottom) {
			return lists[i];
		}
	}
}

function itemAtPointer(list: Element, y: number): Element | undefined {
	// React task-item views wrap their <li> in a renderer element. Match
	// items by their owning list so wrappers count without including nested items.
	return Array.from(list.querySelectorAll("li")).find((item) => {
		if (item.closest("ul, ol") !== list) return false;
		const rect = item.getBoundingClientRect();
		return y >= rect.top && y < rect.bottom;
	});
}

// Keep the previous handle in a list's vertical gaps, including nested lists.
export function isBetweenListItems(editorElement: HTMLElement, event: MouseEvent): boolean {
	const list = listAtPointer(editorElement, event);
	return !!list && !itemAtPointer(list, event.clientY);
}

/** Keep an indented row's empty gutter from resolving to an ancestor item. */
export function retargetListHover(editorElement: HTMLElement, event: MouseEvent): boolean {
	const list = listAtPointer(editorElement, event);
	const item = list && itemAtPointer(list, event.clientY);
	const target = event.target;
	if (!item || !(target instanceof Element)) return false;
	const rect = item.getBoundingClientRect();
	// List markers can target their <li> outside its bounding box, while caret
	// hit testing there still resolves to the parent. Project those moves too.
	if (item.contains(target) && event.clientX >= rect.left && event.clientX < rect.right) return false;
	if (!item.contains(target) && !target.contains(item)) return false;
	const clientX = Math.min(Math.max(event.clientX, rect.left + 4), rect.right - 4);
	item.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY: event.clientY }));
	return true;
}

/** Project a hover beside the editor into its content column. */
export function forwardBlockHover(editorElement: HTMLElement, controls: HTMLElement, event: MouseEvent): void {
	const target = event.target;
	if (!(target instanceof Node) || editorElement.contains(target) || controls.contains(target)) return;
	if (target instanceof Element && target.closest("[data-slot], button, input, [role=dialog]")) return;
	const rect = editorElement.getBoundingClientRect();
	if (event.clientY < rect.top || event.clientY > rect.bottom) return;
	if (event.clientX >= rect.left && event.clientX <= rect.right) return;
	const clientX = event.clientX < rect.left ? rect.left + 4 : rect.right - 4;
	// Tiptap already batches hit testing in a frame. A second frame here can
	// replay an old margin hover after the pointer has entered a nested item.
	editorElement.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY: event.clientY }));
}
