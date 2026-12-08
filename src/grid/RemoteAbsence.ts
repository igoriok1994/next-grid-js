// What the core reports when infinite, server-side or viewport rows are used without the remote
// module.

export function missingRemoteModule(): Error {
    return new Error('Remote rows require RemoteModule');
}
