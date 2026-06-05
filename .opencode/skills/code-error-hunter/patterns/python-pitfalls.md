# Python smell dictionary

> Compact reference for the `searcher` subagent.
>
> The catalogue is **recommendatory**. If the searcher finds an issue not listed here, it should still report it under an open-vocabulary `category`. The dictionary is a starting point for hypotheses, not a complete checklist.

---

## Part A — OO smells

These eight smells are well-grounded in literature and statistically observed in Python codebases (Vavrová & Zaytsev, 2017). Each entry: short definition, typical symptoms, and what does *not* count.

### A1. Long Method
- **What.** A method (or function) too long to be understood at a glance — does too many things.
- **Symptoms.** High line count, high cyclomatic complexity (CC ≥ 10), many local variables, multiple distinct responsibilities visible from comments or section breaks.
- **Not a finding.** A long but linear, dataset-defining function (e.g. a dispatch table, a constants block).

### A2. Long Parameter List
- **What.** A function whose signature requires too many arguments, often because it acts on multiple objects or is over-parameterized.
- **Symptoms.** ≥ 5 positional/keyword parameters; `*args, **kwargs` used to hide a wide set of options; boolean flags that switch behavior.
- **Not a finding.** Dataclass-like constructors mirroring an external schema (DB row, protobuf, API payload).

### A3. Large Class
- **What.** A class trying to do too much — many attributes and many methods.
- **Symptoms.** > 20 methods or > 15 attributes; multiple distinct responsibilities visible from method names; high `loc` of the file relative to peers.
- **Not a finding.** Typed enum-like classes, declarative config classes with many fields and no logic.

### A4. Data Class
- **What.** A class that holds only fields with getter/setter access and no behavior — a record masquerading as a class.
- **Symptoms.** Public attributes only, methods are trivial accessors, methods do not coordinate state. Other modules manipulate its data instead of asking it to.
- **Not a finding.** `@dataclass`, `NamedTuple`, `pydantic.BaseModel` — these are *intended* data containers. The smell applies to plain hand-rolled `class Foo: ...` that *should* have behavior but doesn't.

### A5. Feature Envy
- **What.** A method that is more interested in another class's data than in its own.
- **Detection (Lanza & Marinescu).** ATFD > Few AND LAA < 1/3 AND FDP ≤ Few — that is, the method touches many foreign attributes, accesses fewer of its own, but those foreign accesses concentrate on one external class.
- **Symptoms.** Long chains `other.x.y.z`; method body dominated by `other.attr` reads and `other.attr = ...` writes.
- **Not a finding.** Visitor pattern, intentional adapters, validators that legitimately work on external data.

### A6. Dispersed Coupling
- **What.** A method or class scattered across many unrelated modules — its dependencies are spread thin.
- **Symptoms.** High out-degree to many distinct modules; imports from very different layers (UI + DB + crypto + IO from one module).
- **Not a finding.** Application entry points (CLI, main) — they *legitimately* wire many parts together.

### A7. Intensive Coupling
- **What.** A method very tightly coupled to one specific other class — it knows too much about its peer.
- **Symptoms.** Many calls into the same external class; reaches into private members (`other._internal`); shared mutable state across the boundary.
- **Not a finding.** Composition: a class genuinely owning and delegating to a helper.

### A8. Refused Bequest
- **What.** A subclass that does not use the methods/state of its parent — inheritance for code reuse rather than substitution (LSP violation).
- **Symptoms.** Subclass overrides most parent methods with `raise NotImplementedError`, or with entirely different behavior; does not call `super()`.
- **Not a finding.** Abstract base classes with deliberately empty methods; mixins with optional hooks.

---

## Part B — Python-specific pitfalls

These are not "smells" in the OO sense but error-prone Python patterns. They are dirt-cheap to grep but produce real bugs.

### B1. Mutable default arguments
`def f(items=[]):` — the list is created once at definition time and persists across calls. Same applies to `={}` and `=set()`. Use `None` as sentinel and create fresh inside.

### B2. Late-binding closures in a loop
`[lambda x: i * x for i in range(5)]` returns five lambdas all bound to the *final* value of `i` (= 4). Bind early via `lambda x, i=i: ...`, `functools.partial`, or extract into a factory function.

### B3. Modifying a collection while iterating it
`for x in lst: lst.append(...)` (or `del`, or set/dict mutation) — silently skips elements or loops forever. Iterate over a copy or build a new collection.

### B4. Bare `except:` or overly broad `except Exception`
Swallows `KeyboardInterrupt`, `SystemExit`, and unrelated bugs. Catch only what you handle. If a finally-style cleanup is needed, use `try/finally` or a context manager.

### B5. `assert` for runtime validation
`assert x is not None` is removed when Python is run with `-O`. Use explicit `if not ...: raise ValueError(...)` for production checks. `assert` is for invariants the developer believes always hold during testing.

### B6. `is` vs `==` for strings, numbers, small ints
CPython interns short strings and small ints, so `s is "hello"` may pass during dev and break on long strings. Use `==` for value comparison; `is` only for `None`, `True`, `False`, and explicit identity.

### B7. Type annotation lies
`def f() -> int: ...; return None` in some branch (often `except`); `Optional[T]` returned where the caller can never get `None` in practice. The lie shifts the bug to call sites.

### B8. Inconsistent return types
`return None` mixed with `return concrete_value` mixed with `return False`. Caller has to inspect three types of "no result". If the function may fail, raise; if it returns optional, document with `Optional[T]`.

### B9. Sync I/O inside `async def`, or forgotten `await`
`requests.get(url)` (blocking) inside an `async` function blocks the entire event loop. `asyncio.sleep(1)` (without `await`) returns a coroutine that is never scheduled. Use `aiohttp`/`httpx`, always `await` coroutines.

### B10. Mutable class attributes
```python
class Box:
    items = []          # shared across all Box instances
```
First instance to mutate `items` mutates them for everyone. Initialize in `__init__` or use `field(default_factory=list)` for `@dataclass`.

### B11. Resource leak — no context manager
Resource-owning classes (file/socket/lock/connection) without `__enter__`/`__exit__` rely on callers to call `close()` and on exceptions never happening. Wrap with `contextlib.contextmanager` or implement the protocol.

### B12. Exception in `__init__` without cleanup
If `__init__` opens resources and then raises, `__del__` may run on a partially-initialized object — undefined behavior. Either acquire resources before any work, or release them on `except` before re-raising.

### B13. `__del__` for cleanup is unreliable
Garbage collector ordering is not guaranteed; reference cycles delay `__del__` indefinitely. Use a context manager for deterministic cleanup; treat `__del__` as a best-effort safety net.

### B14. `eval` / `exec` / `pickle.loads` / `yaml.load` / `subprocess(shell=True)` on untrusted input
Arbitrary code execution channels. `yaml.safe_load` instead of `yaml.load`; `ast.literal_eval` instead of `eval` for literals; `shell=False` with a list of args; `pickle` only on data you produced yourself.

### B15. Hardcoded secrets
API keys, tokens, passwords as string literals in source. Even comments. Use environment variables, a secrets manager, or a dedicated config file outside VCS.

### B16. Weak randomness for security
`random.random()` / `random.choice()` are predictable. For tokens, IDs, passwords use `secrets.token_*`.

### B17. Floating-point equality
`a == b` for floats fails for arithmetic results. Use `math.isclose(a, b, rel_tol=..., abs_tol=...)`.

### B18. Wildcard imports
`from x import *` pollutes namespace, hides symbol origin, breaks linters and type checkers. Prefer explicit imports or expose a curated `__all__`.

### B19. Asymmetric dunder methods
`__eq__` without `__hash__` (the class becomes unhashable in `set`/`dict`). `__enter__` without `__exit__`. `__lt__` without the rest of the ordering — use `functools.total_ordering`.

### B20. Single-element tuple without trailing comma
`x = (item)` is `item`, not a tuple. `x = (item,)` is the tuple. Beware of this in decorator arguments and returns.

### B21. Logging mistakes
`print(...)` instead of a logger; `logger.error(str(e))` instead of `logger.exception(...)` (loses traceback); leaking secrets/PII to logs; logging inside hot loops.

### B22. Recursion without depth control
Python's default recursion limit is ~1000. Recursive descent over user data can blow the stack on adversarial input. Either use an explicit stack/queue or raise the limit *and* enforce a domain-specific bound.

### B23. Quadratic patterns on lists
`if x in lst:` inside a loop over `lst` is O(n²). Convert to `set` for membership tests; use `dict` for lookup-by-key.

### B24. Unbounded `lru_cache` / memoization on user input
`@lru_cache(maxsize=None)` on a function called with arbitrary input is a memory leak. Set a finite maxsize or use a TTL/eviction strategy.

---

## How the searcher should use this

1. **Don't read the whole file every time.** Skim Part A and Part B section headers to understand the catalogue, then revisit individual entries when a specific hypothesis emerges.
2. **Treat A1-A8 as semantic categories.** Each requires reading and understanding code, not just counting. The `signals` block (radon) and graph metrics give numerical hints; confirmation requires the searcher's judgment.
3. **Treat B1-B24 as cheap regex-friendly checks.** Many are caught by structural grep. They have very few false positives.
4. **Open-vocabulary is allowed.** If a finding doesn't map to anything here, report it under a self-chosen `category` and include a clear `consequence`.
5. **Don't double-count.** A long method that also imports from many modules is *one* finding; pick the dominant category and add a one-line cross-reference.
