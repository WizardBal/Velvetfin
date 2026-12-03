async function work(): Promise<void> {
    await Promise.resolve();
}

/** Start a pending operation. */
export function start(): void {
    work();
}
