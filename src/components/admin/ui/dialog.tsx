"use client";

import * as React from "react";
import {
  DialogBackdrop,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
} from "@ui-sdk/react/dialog";

import { cn } from "./kit";
export { Dialog, DialogClose } from "@ui-sdk/react/dialog";

// `data-closed:opacity-0` on the backdrop and the content: UI SDK drops `data-ending-style` two frames after a part's
// own exit ends, but keeps the popup shown until the slower part (backdrop or content) finishes. Without the closed
// floor, the faster part fades back in for those frames and the dialog closes, reopens and closes.
function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogContentPrimitive>) {
  return (
    <>
      <DialogBackdrop className="fixed inset-0 z-50 bg-primary/35 transition-opacity duration-200 motion-reduce:transition-none data-closed:opacity-0 data-ending-style:opacity-0 data-starting-style:opacity-0" />
      <DialogContentPrimitive
        className={cn(
          "bg-popover text-popover-foreground fixed inset-0 z-50 m-auto grid grid-cols-[minmax(0,1fr)] h-fit max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] gap-4 overflow-y-auto rounded-xl p-6 ring-1 ring-foreground/10 outline-none transition-[opacity,scale] duration-200 motion-reduce:transition-none data-closed:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 sm:max-w-lg",
          className,
        )}
        {...props}
      >
        {children}
      </DialogContentPrimitive>
    </>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogTitlePrimitive>) {
  return (
    <DialogTitlePrimitive
      className={cn("text-lg font-medium leading-none", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogDescriptionPrimitive>) {
  return (
    <DialogDescriptionPrimitive
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
