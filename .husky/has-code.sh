# Reads file paths on stdin; succeeds when at least one of them is code or config.
# Documents (the same set .prettierignore leaves to hand editing) need no checks.
has_code() {
	grep -qvE '(^$|\.md$|^docs/|^\.claude/)'
}
