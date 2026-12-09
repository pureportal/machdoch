export interface paths {
    "/labels": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List labels
         * @description Lists a team's labels, archived ones included, ordered by name. Use set_issue_labels to put labels on an issue.
         */
        get: operations["list_labels"];
        put?: never;
        /**
         * Create a label
         * @description Creates a label for a team. Names are unique per team, ignoring case; a team has at most 200 labels.
         */
        post: operations["create_label"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/labels/{labelId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Update a label
         * @description Renames, recolors, archives or restores a label. Archived labels stay on issues but cannot be added again.
         */
        patch: operations["update_label"];
        trace?: never;
    };
    "/issues/{issueId}/labels": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get an issue's labels
         * @description Returns the labels on one issue.
         */
        get: operations["get_issue_labels"];
        /**
         * Set an issue's labels
         * @description Replaces the labels on an issue with the given list. Send the full list: labels left out are removed. Labels must belong to the issue's team.
         */
        put: operations["set_issue_labels"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Problem: {
            type: string;
            title: string;
            status: number;
            detail: string;
            /** @enum {string} */
            code: "invalid_input" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "precondition_failed" | "rate_limited" | "unavailable" | "internal";
            requestId: string;
            errors?: {
                path: string;
                message: string;
            }[];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    list_labels: {
        parameters: {
            query: {
                teamId: string;
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                        nextCursor: string | null;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    create_label: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description Team ID. Find teams with list_teams. */
                    teamId: string;
                    title: string;
                    /** @enum {string} */
                    color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                };
            };
        };
        responses: {
            /** @description OK */
            201: {
                headers: {
                    Location?: string;
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        id: string;
                        uri: string;
                        /** Format: uri */
                        webUrl: string;
                        title: string;
                        /** Format: date-time */
                        createdAt: string;
                        /** Format: date-time */
                        updatedAt: string;
                        teamId: string;
                        /** @enum {string} */
                        color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                        archived: boolean;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    update_label: {
        parameters: {
            query?: never;
            header?: {
                "If-Match"?: string;
            };
            path: {
                labelId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    title?: string;
                    /** @enum {string} */
                    color?: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                    archived?: boolean;
                };
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        id: string;
                        uri: string;
                        /** Format: uri */
                        webUrl: string;
                        title: string;
                        /** Format: date-time */
                        createdAt: string;
                        /** Format: date-time */
                        updatedAt: string;
                        teamId: string;
                        /** @enum {string} */
                        color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                        archived: boolean;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_issue_labels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                issueId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        issueId: string;
                        labels: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    set_issue_labels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                issueId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    labelIds: string[];
                };
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        issueId: string;
                        labels: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
}
