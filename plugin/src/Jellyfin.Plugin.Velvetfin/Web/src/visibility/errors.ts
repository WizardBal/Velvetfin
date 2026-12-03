export class VisibilityUnknownError extends Error {
    constructor() { super('Library visibility is not yet known'); this.name = 'VisibilityUnknownError'; }
}

export class VisibilityChangedError extends Error {
    constructor() { super('Library visibility changed while loading'); this.name = 'VisibilityChangedError'; }
}
