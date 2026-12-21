import { useState, useEffect, useRef, useCallback } from "react";
import { Editor } from "@tiptap/react";
import {
	registerSuggestionCallbacks,
	unregisterSuggestionCallbacks,
	SuggestionItem,
} from "@/components/editor/noteLinking";

interface SuggestionPosition {
	top?: number;
	bottom?: number;
	left: number;
}

export function useSuggestionCallbacks(editor: Editor | null) {
	const [items, setItems] = useState<SuggestionItem[]>([]);
	const [position, setPosition] = useState<SuggestionPosition | null>(null);
	const [visible, setVisible] = useState(false);
	const commandRef = useRef<((item: SuggestionItem) => void) | null>(null);
	const frameRef = useRef(0);

	const closeSuggestion = useCallback(() => {
		cancelAnimationFrame(frameRef.current);
		commandRef.current = null;
		setVisible(false);
	}, []);

	const handleCommand = useCallback((item: SuggestionItem) => {
		commandRef.current?.(item);
		closeSuggestion();
	}, [closeSuggestion]);

	useEffect(() => {
		if (!editor) return;

		registerSuggestionCallbacks(
			editor,
			(props) => {
				if (!props.clientRect) return;
				const clientRect = props.clientRect();
				if (!clientRect) return;

				const spaceBelow = window.innerHeight - clientRect.bottom;
				const showAbove = spaceBelow < 340 && clientRect.top > spaceBelow;

				cancelAnimationFrame(frameRef.current);
				frameRef.current = requestAnimationFrame(() => {
					commandRef.current = props.command;
					setItems(props.items);
					setPosition({
						top: showAbove ? undefined : clientRect.bottom + 4,
						bottom: showAbove
							? window.innerHeight - clientRect.top + 4
							: undefined,
						left: clientRect.left,
					});
					setVisible(true);
				});
			},
			closeSuggestion,
		);

		return () => {
			unregisterSuggestionCallbacks(editor);
			closeSuggestion();
		};
	}, [editor, closeSuggestion]);

	return {
		suggestionItems: items,
		suggestionPosition: position,
		suggestionVisible: visible,
		handleSuggestionCommand: handleCommand,
		closeSuggestion,
	};
}
