import { computeLayout, type LayoutJob } from "./graphLayout";

self.onmessage = (event: MessageEvent<LayoutJob>) => {
  const positions = computeLayout(event.data);
  (self as unknown as Worker).postMessage(positions, [positions.buffer]);
};
