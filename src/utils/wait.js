// Whether promise settles within ms. The timer goes with it: one left running kept a process that was done from
// exiting until it fired.
export async function settlesWithin(promise, ms) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, ms, false); });
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}
