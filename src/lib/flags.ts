const on = (val: string | undefined, fallback = true) =>
  val === undefined || val === "" ? fallback : val.toLowerCase() !== "false";

export const FLAGS = {
  BULK_DELIVERY: on(process.env.NEXT_PUBLIC_FLAG_BULK_DELIVERY, true),
  COMMAND_PALETTE: on(process.env.NEXT_PUBLIC_FLAG_COMMAND_PALETTE, true),
  DRAFT_AUTOSAVE: on(process.env.NEXT_PUBLIC_FLAG_DRAFT_AUTOSAVE, true),
};
