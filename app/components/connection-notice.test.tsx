import { render } from "@testing-library/react";
import { expect, test } from "vitest";

import { ConnectionNotice } from "./connection-notice";

test("speaks up only while reconnecting, from a live region that is always there", () => {
  const { container, rerender } = render(<ConnectionNotice reconnecting={false} />);
  const region = container.querySelector("[aria-live='polite']");
  expect(region).toBeInTheDocument();
  expect(region).toBeEmptyDOMElement();

  rerender(<ConnectionNotice reconnecting />);
  expect(container.querySelector("[aria-live='polite']")).toBe(region);
  expect(region).toHaveTextContent("Connection lost. Reconnecting…");

  rerender(<ConnectionNotice reconnecting={false} />);
  expect(region).toBeEmptyDOMElement();
});
