"""
Multithreaded search: scan 2..LIMIT and build every hybrid prime object found.

Two ways of splitting the work across threads are compared:
  chunks  each thread gets one contiguous slice of the range (unbalanced:
          big numbers take longer to test, so the last slice is the slowest)
  queue   the range is cut into many small blocks on a thread-safe queue,
          and threads grab the next block whenever they finish one (balanced)

Run:  python3 main.py [--limit N] [--threads T]
"""
from __future__ import annotations

import argparse
import os
import queue
import sys
import threading
import time
from dataclasses import dataclass, field

from number_kinds import (HYBRIDS, Fibonacci, FibonacciPrime, Mersenne,
                          MersennePrime, NotInCategory, Prime, TwoSquaresPrime)


@dataclass
class Found:
    """One thread's private results. Merged into the shared total at the end."""
    prime_count: int = 0
    by_class: dict[type, list] = field(default_factory=lambda: {h: [] for _, h in HYBRIDS})

    def merge(self, other: Found) -> None:
        self.prime_count += other.prime_count
        for cls, items in other.by_class.items():
            self.by_class[cls].extend(items)


def scan(lo: int, hi: int, found: Found) -> None:
    """Test every n in [lo, hi). Uses the cheap rule() checks to decide, then
    builds the object -- whose constructor re-validates as a safety net.

    (Why not just try every constructor and catch NotInCategory? Because almost
    every attempt would fail, and raising an exception per number is slow.
    "Check first, then build" is the usual pattern in a hot loop.)
    """
    hybrids = HYBRIDS               # local reference: avoids repeated global lookups
    for n in range(lo, hi):
        if not Prime.rule(n):
            continue
        found.prime_count += 1
        for category, hybrid in hybrids:
            if category.rule(n):
                found.by_class[hybrid].append(hybrid(n))


def search(limit: int, n_threads: int, strategy: str, block: int = 2_000):
    merged = Found()
    lock = threading.Lock()                 # guards `merged`
    busy = [0.0] * n_threads                # each thread writes only its own slot

    if strategy == "chunks":
        edges = [2 + (limit - 1) * i // n_threads for i in range(n_threads + 1)]
        slices = [(edges[i], edges[i + 1]) for i in range(n_threads)]
    else:
        jobs: queue.Queue[tuple[int, int]] = queue.Queue()   # thread-safe by design
        for lo in range(2, limit + 1, block):
            jobs.put((lo, min(lo + block, limit + 1)))

    def worker(i: int) -> None:
        local = Found()
        start = time.perf_counter()
        if strategy == "chunks":
            scan(*slices[i], local)
        else:
            while True:
                try:
                    lo, hi = jobs.get_nowait()
                except queue.Empty:
                    break
                scan(lo, hi, local)
        busy[i] = time.perf_counter() - start
        with lock:                          # the only shared write, once per thread
            merged.merge(local)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n_threads)]
    start = time.perf_counter()
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return merged, time.perf_counter() - start, busy


def owner(cls: type, attr: str) -> str:
    return next(c.__name__ for c in cls.__mro__ if attr in c.__dict__)


def show_hierarchy() -> None:
    print("=== Multiple inheritance ===")
    for cls in (FibonacciPrime, MersennePrime, TwoSquaresPrime):
        print(f"  {cls.__name__:<16} MRO: {' -> '.join(c.__name__ for c in cls.__mro__[1:-1])}")
    fp = FibonacciPrime(13)
    print(f"\n  FibonacciPrime(13): totient()={fp.totient()} (from {owner(FibonacciPrime, 'totient')}), "
          f"index={fp.index}, next_fibonacci()={fp.next_fibonacci()} "
          f"(from {owner(FibonacciPrime, 'next_fibonacci')})")
    mp = MersennePrime(31)
    print(f"  MersennePrime(31): exponent()={mp.exponent()} (from {owner(MersennePrime, 'exponent')}), "
          f"perfect_number()={mp.perfect_number()} (its own: needs both parents)")
    tp = TwoSquaresPrime(13)
    print(f"  TwoSquaresPrime(13): squares={tp.squares}")
    print("\n  Either parent can veto:")
    for cls, n in ((FibonacciPrime, 21), (FibonacciPrime, 7), (MersennePrime, 15), (TwoSquaresPrime, 7)):
        try:
            cls(n)
        except NotInCategory as e:
            print(f"    {cls.__name__}({n}) -> NotInCategory: {e}")
    print()


def show_results(found: Found, limit: int) -> None:
    fib = sorted(found.by_class[FibonacciPrime], key=lambda x: x.n)
    mer = sorted(found.by_class[MersennePrime], key=lambda x: x.n)
    two = sorted(found.by_class[TwoSquaresPrime], key=lambda x: x.n)
    print(f"=== Found up to {limit:,}: {found.prime_count:,} primes ===")
    print("  Fibonacci primes: " + ", ".join(f"{p.n} (F{p.index})" for p in fib))
    print("  Mersenne primes:  " + ", ".join(f"{p.n} = 2^{p.exponent()}-1" for p in mer))
    print("  -> perfect nums:  " + ", ".join(f"{p.perfect_number():,}" for p in mer))
    print(f"  Two-squares primes: {len(two):,}, e.g. "
          + ", ".join(f"{p.n}={p.squares[0]}^2+{p.squares[1]}^2" for p in two[:6]))
    fermat = all(p.n == 2 or p.n % 4 == 1 for p in two)
    expected = sum(1 for n in range(5, limit + 1, 4) if Prime.rule(n)) + 1   # +1 for 2
    print(f"  Fermat's two-square theorem check: all are 2 or 1 mod 4: {fermat}; "
          f"none missing: {len(two) == expected}\n")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--limit", type=int, default=500_000)
    p.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    args = p.parse_args()

    show_hierarchy()

    found, t1, _ = search(args.limit, 1, "chunks")
    show_results(found, args.limit)

    gil = getattr(sys, "_is_gil_enabled", lambda: True)()
    print(f"=== Timing (Python {sys.version.split()[0]}, GIL {'ON' if gil else 'OFF'}) ===")
    print(f"  {'1 thread':<26}{t1:7.3f}s")
    for strategy in ("chunks", "queue"):
        f, t, busy = search(args.limit, args.threads, strategy)
        assert f.prime_count == found.prime_count       # same answer either way
        per = ", ".join(f"{b:.2f}s" for b in busy)
        print(f"  {f'{args.threads} threads, {strategy}':<26}{t:7.3f}s   speedup {t1 / t:4.2f}x"
              f"   each thread busy: {per}")
    if gil:
        print("\n  With the GIL on, only one thread runs Python code at a time, so there's no\n"
              "  speedup. Try a free-threaded build: python3.13t or python3.14t.")


if __name__ == "__main__":
    main()
