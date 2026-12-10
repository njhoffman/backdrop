// @inquirer/prompts is slow to load, so only a prompt loads it
export const input = async (...args) => (await import('@inquirer/prompts')).input(...args);
export const select = async (...args) => (await import('@inquirer/prompts')).select(...args);

// Asks with one @inquirer/prompts function (input, select); Ctrl-C answers null instead of throwing
// ExitPromptError, so a command can stop cleanly rather than print a stack trace
export async function ask(prompt, options) {
  try {
    return await prompt(options);
  } catch (error) {
    if (error?.name === 'ExitPromptError') return null;
    throw error;
  }
}
