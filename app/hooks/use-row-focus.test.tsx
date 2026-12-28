import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo } from "react";
import { expect, test } from "vitest";

import { ACTIVITIES_HEADING_ID } from "@/lib/activity-focus";
import { useRowFocus } from "./use-row-focus";

function List({ ids }: { ids: number[] }) {
  useRowFocus(useMemo(() => ids, [ids]));
  return (
    <>
      <h1 id={ACTIVITIES_HEADING_ID} tabIndex={-1}>
        Activities
      </h1>
      <button type="button">Elsewhere</button>
      <p>Blank space</p>
      {ids.map((id) => (
        <a key={id} href={`/${id}`} data-activity-link={id}>
          Row {id}
        </a>
      ))}
    </>
  );
}

test("when the focused row leaves the list, focus moves to the row after it", () => {
  const { rerender } = render(<List ids={[1, 2, 3]} />);
  screen.getByRole("link", { name: "Row 2" }).focus();

  rerender(<List ids={[1, 3]} />);

  expect(screen.getByRole("link", { name: "Row 3" })).toHaveFocus();
});

test("when the last row leaves, focus moves to the page heading", () => {
  const { rerender } = render(<List ids={[1]} />);
  screen.getByRole("link", { name: "Row 1" }).focus();

  rerender(<List ids={[]} />);

  expect(screen.getByRole("heading", { name: "Activities" })).toHaveFocus();
});

test("a row leaving does not pull focus back from another control", () => {
  const { rerender } = render(<List ids={[1, 2, 3]} />);
  screen.getByRole("link", { name: "Row 2" }).focus();
  screen.getByRole("button", { name: "Elsewhere" }).focus();

  rerender(<List ids={[1, 3]} />);

  expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
});

test("a row leaving does not bring back focus the owner clicked away", async () => {
  const { rerender } = render(<List ids={[1, 2, 3]} />);
  screen.getByRole("link", { name: "Row 2" }).focus();
  await userEvent.click(screen.getByText("Blank space"));

  rerender(<List ids={[1, 3]} />);

  expect(document.body).toHaveFocus();
});
