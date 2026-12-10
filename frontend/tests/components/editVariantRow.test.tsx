import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { api } from "@/lib/api/axios";
import userEvent from "@testing-library/user-event";
import EditVariantRow from "@/app/(admin)/admin/items/edit/[id]/editVariantRow";
import type { EditableVariant } from "@/types/item";

vi.mock("@/components/pages/ImagePreview", () => ({
  ImagePreview: () => <span data-testid="image-preview" />,
}));

const existing = (over: Partial<EditableVariant> = {}): EditableVariant => ({
  backendId: 7,
  localId: "a",
  baseOpening: "100.000",
  stockMeters: "100.000",
  displayOrder: "Natural",
  imageUrl: null,
  newImage: null,
  imagePreview: null,
  isRollTracked: true,
  rollCount: 1,
  activeRollCount: 1,
  ...over,
});

const noop = () => {};

afterEach(() => vi.restoreAllMocks());

function EditableRow({ isNew = false }: { isNew?: boolean }) {
  const [variant, setVariant] = useState(() =>
    isNew
      ? existing({ backendId: -1, baseOpening: "0" })
      : existing({ availableMeters: "-1.000", stockMeters: "110.000" }),
  );
  return (
    <EditVariantRow
      variant={variant}
      index={0}
      isOnly
      isNew={isNew}
      onChange={(patch) => setVariant((previous) => ({ ...previous, ...patch }))}
      onDelete={noop}
      onPickImage={noop}
    />
  );
}

function renderRow(
  variant: EditableVariant,
  isNew = false,
  children?: React.ReactNode,
) {
  return render(
    <EditVariantRow
      variant={variant}
      index={0}
      isOnly
      isNew={isNew}
      onChange={noop}
      onDelete={noop}
      onPickImage={noop}
    >
      {children}
    </EditVariantRow>,
  );
}

describe("EditVariantRow stock figures", () => {
  it("shows order, physical and active-roll figures on the card", () => {
    renderRow(
      existing({
        availableMeters: "40.000",
        stockMeters: "100.000",
        isRollTracked: true,
        rollCount: 1,
        activeRollCount: 1,
      }),
    );

    expect(screen.getByText("Available to order")).toBeTruthy();
    expect(screen.getByText("40 m")).toBeTruthy();
    expect(screen.getByText("Physical stock")).toBeTruthy();
    expect(screen.getAllByText("100 m").length).toBeGreaterThan(0);
    expect(screen.getByText("Active rolls")).toBeTruthy();
    expect(screen.getAllByText("1").length).toBeGreaterThan(0);
    expect(screen.getByText("Natural")).toBeTruthy();
  });

  it("shows roll-less physical stock alongside available-to-order stock", () => {
    renderRow(
      existing({
        baseOpening: "1000",
        availableMeters: "1000",
        stockMeters: "800",
        isRollTracked: false,
        activeRollCount: 0,
      }),
    );

    expect(screen.getAllByText("1,000 m").length).toBeGreaterThan(0);
    expect(screen.getByText("Physical stock")).toBeTruthy();
    expect(screen.getByText("800 m")).toBeTruthy();
  });

  it("keeps the card to the three stock figures and actions", () => {
    renderRow(existing({ untrackedStockMeters: "1000.000" }));

    expect(screen.queryByText("Stock details")).toBeNull();
    expect(screen.queryByText(/untracked physical/i)).toBeNull();
    expect(screen.getByRole("button", { name: /adjust stock/i })).toBeTruthy();
  });

  it("keeps the physical roll panel inside the variant card", () => {
    renderRow(
      existing(),
      false,
      <div data-testid="physical-roll-panel">Physical Rolls</div>,
    );

    const panel = screen.getByTestId("physical-roll-panel");
    expect(panel.closest(".rounded-card.border")).not.toBeNull();
  });

  it("sets a colour with negative availability to the amount entered", async () => {
    const user = userEvent.setup();
    const save = Promise.withResolvers<{ data: { base_opening: string; available_meters: string } }>();
    const patch = vi.spyOn(api, "patch").mockReturnValue(save.promise);
    render(<EditableRow />);

    await user.click(screen.getByRole("button", { name: /adjust stock/i }));
    const input = screen.getByLabelText<HTMLInputElement>("New available-to-order quantity in metres");
    expect(screen.getByText("Currently available to order: -1 m")).toBeTruthy();
    expect(input.value).toBe("");

    await user.type(input, "100");
    await user.click(screen.getByRole("button", { name: /save adjustment/i }));
    expect(patch).toHaveBeenCalledWith("/api/items/variants/7/order-stock/", { available_meters: "100" });
    const savingButton = screen.getByRole<HTMLButtonElement>("button", { name: /saving/i });
    expect(savingButton.disabled).toBe(true);
    await user.click(savingButton);
    expect(patch).toHaveBeenCalledTimes(1);

    save.resolve({ data: { base_opening: "201.000", available_meters: "100.000" } });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("100 m")).toBeTruthy();
    expect(screen.getByText("110 m")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /adjust stock/i }));
    expect(screen.getByLabelText<HTMLInputElement>("New available-to-order quantity in metres").value)
      .toBe("100.000");
  });

  it("keeps a failed adjustment open and lets the user retry a zero balance", async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, "patch")
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ data: { base_opening: "101.000", available_meters: "0.000" } });
    render(<EditableRow />);

    await user.click(screen.getByRole("button", { name: /adjust stock/i }));
    const input = screen.getByLabelText<HTMLInputElement>("New available-to-order quantity in metres");
    await user.clear(input);
    await user.type(input, "0.0001");
    const save = screen.getByRole("button", { name: /save adjustment/i });
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).toContain("up to three decimal places");
    expect(patch).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "0");
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).toContain("Connection lost");
    expect(input.value).toBe("0");
    await user.click(save);
    expect(patch).toHaveBeenLastCalledWith("/api/items/variants/7/order-stock/", { available_meters: "0" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("0 m")).toBeTruthy();
  });

  it("applies an opening balance locally for a new colour", async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, "patch");
    render(<EditableRow isNew />);

    await user.click(screen.getByRole("button", { name: /adjust stock/i }));
    const input = screen.getByLabelText("Opening order-stock base in metres");
    await user.clear(input);
    await user.type(input, "125");
    await user.click(screen.getByRole("button", { name: /apply adjustment/i }));
    expect(patch).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByText("125 m")).toHaveLength(2);
  });

  it("opens Receive Rolls from the card", async () => {
    const user = userEvent.setup();
    const onRequestReceive = vi.fn();
    render(
      <EditVariantRow
        variant={existing()}
        index={0}
        isOnly
        isNew={false}
        onChange={noop}
        onDelete={noop}
        onPickImage={noop}
        onRequestReceive={onRequestReceive}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /receive rolls/i }),
    );

    expect(onRequestReceive).toHaveBeenCalledTimes(1);
  });
});
