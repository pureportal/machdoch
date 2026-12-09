export type ClientConsent =
  | {
      status: "ready";
      client: { name: string; host: string };
      scopes: string[];
    }
  | { status: "redirect"; location: string }
  | { status: "invalid"; message: string };
