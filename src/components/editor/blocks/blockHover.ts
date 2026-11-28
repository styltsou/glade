// Keep the previous handle in a list's vertical gaps, including nested lists.
export function isBetweenListItems(editorElement: HTMLElement, event: MouseEvent): boolean {
	if (!(event.target instanceof Element) || !editorElement.contains(event.target)) return false;
	const list = event.target.closest("ul, ol");
	if (!list || !editorElement.contains(list)) return false;
	// Innermost list under the pointer wins (document order puts it last).
	const lists: Element[] = [list, ...Array.from(list.querySelectorAll("ul, ol"))];
	let hoveredList: Element | undefined;
	for (let i = lists.length - 1; i >= 0; i--) {
		const rect = lists[i].getBoundingClientRect();
		if (event.clientY >= rect.top && event.clientY < rect.bottom) {
			hoveredList = lists[i];
			break;
		}
	}
	if (!hoveredList) return false;
	// React task-item views wrap their <li> in a renderer element. Match
	// items by their owning list so wrappers count without including nested items.
	return !Array.from(hoveredList.querySelectorAll("li")).some((item) => {
		if (item.closest("ul, ol") !== hoveredList) return false;
		const rect = item.getBoundingClientRect();
		return event.clientY >= rect.top && event.clientY < rect.bottom;
	});
}
