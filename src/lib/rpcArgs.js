// JSON.stringify drops undefined values, so one undefined argument changes an
// RPC call's shape: PostgREST cannot resolve the overload and answers PGRST202,
// which reads exactly like a missing function. Send null instead, so a bad
// argument surfaces as the function's own status rather than 'rpc_missing'.
export const rpcArgs = (args) =>
  Object.fromEntries(Object.entries(args || {}).map(([key, value]) => [key, value === undefined ? null : value]));
