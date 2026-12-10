import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import OrderPage from "@/app/(agent-order)/agent/order/new/[id]/page";
import InvoicePage from "@/app/(agent-order)/agent/order/orderform/[orderId]/page";

const { api, router } = vi.hoisted(() => ({
  api: { getOne: vi.fn(), update: vi.fn(), mergeItems: vi.fn(), placeOrder: vi.fn(), invoiceOrder: vi.fn() },
  router: { push: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ id: "7", orderId: "42" }) }));
vi.mock("@/lib/api/order", () => ({ orderApi: api }));
vi.mock("@/lib/api/customer", () => ({ customerApi: { getOne: async () => ({ id: 7, name: "Shop" }) } }));
vi.mock("@/lib/api/transport", () => ({ transportApi: { getActive: async () => [] } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({}) }));
vi.mock("@/components/pages/admin/order-item/OrderItem", () => ({ default: () => null }));
vi.mock("@/components/pages/InvoicePdf", () => ({ InvoicePDF: () => null }));
vi.mock("@react-pdf/renderer", () => ({ pdf: vi.fn() }));

const line = { id: 1, fabric: 8, variant: 3, ordered_quantity: "5.000" };
const order = { id: 42, customer_details: { id: 7 }, status: "DRAFT", totals: {}, items: [line] };

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.setItem("orderKey", "42");
  api.getOne.mockResolvedValue(order);
  api.update.mockResolvedValue(order);
  api.placeOrder.mockResolvedValue({ order_id: 42, shortfall_lines: [] });
});

it("waits for an outstanding save and places the current order with the latest notes", async () => {
  const saving = Promise.withResolvers<void>();
  api.update.mockReturnValue(saving.promise);
  render(<OrderPage />);
  const notes = await screen.findByLabelText("Notes");
  fireEvent.change(notes, { target: { value: "Earlier" } });
  await waitFor(() => expect(api.update).toHaveBeenCalled());
  fireEvent.change(notes, { target: { value: "Final" } });
  localStorage.setItem("orderKey", "99");
  fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
  expect(api.placeOrder).not.toHaveBeenCalled();
  saving.resolve();
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/agent/order/orderform/42"));
  expect(api.placeOrder).toHaveBeenCalledWith(42, expect.objectContaining({ notes: "Final" }));
  expect(api.update).toHaveBeenCalledTimes(1);
});

it("merges duplicates and opens the placed order after the shortfall warning", async () => {
  api.getOne.mockResolvedValue({ ...order, items: [line, { ...line, id: 2 }] });
  api.placeOrder.mockResolvedValue({ order_id: 42, shortfall_lines: [{ order_item_id: 1, shortfall: "2" }] });
  render(<OrderPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Place Order" }));
  fireEvent.click(await screen.findByRole("button", { name: "Proceed" }));
  const done = await screen.findByRole("button", { name: "Got it" });
  expect(api.mergeItems).toHaveBeenCalledWith(42, { keep_item_id: 1, drop_item_ids: [2] });
  localStorage.setItem("orderKey", "99");
  fireEvent.click(done);
  expect(router.push).toHaveBeenCalledWith("/agent/order/orderform/42");
});

it("keeps a rejected placement editable for retry", async () => {
  api.placeOrder.mockRejectedValueOnce(new Error("Placement failed"));
  render(<OrderPage />);
  const submit = await screen.findByRole<HTMLButtonElement>("button", { name: "Place Order" });
  fireEvent.click(submit);
  await waitFor(() => {
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(submit.disabled).toBe(false);
  });
  expect(router.push).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Corrected" } });
  fireEvent.click(submit);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/agent/order/orderform/42"));
  expect(api.placeOrder).toHaveBeenLastCalledWith(42, expect.objectContaining({ notes: "Corrected" }));
});

it("loads the invoice from its URL when another draft is active", async () => {
  localStorage.setItem("orderKey", "99");
  api.invoiceOrder.mockReturnValue(new Promise(() => {}));
  render(<InvoicePage />);
  await waitFor(() => expect(api.invoiceOrder).toHaveBeenCalledWith(42));
  expect(localStorage.getItem("orderKey")).toBe("99");
});
