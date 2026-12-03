import stylelint from 'stylelint';

const ruleName = 'velvetfin/annotated-important';
const messages = stylelint.utils.ruleMessages(ruleName, {
    rejected: 'Explain this !important in a preceding velvetfin-allow-important comment.'
});

// Dashboard and modular stylesheets require a reason for each override.
// The legacy Home and theme-core sheets retain their existing counts.
export default stylelint.createPlugin(ruleName, enabled => (root, result) => {
    if (!enabled) return;
    root.walkDecls(declaration => {
        if (!declaration.important) return;
        const previous = declaration.prev();
        const note = previous?.type === 'comment' && /^velvetfin-allow-important:\s*(\S.{9,})\s*$/.exec(previous.text);
        if (!note) stylelint.utils.report({ ruleName, result, node: declaration, message: messages.rejected });
    });
});
