"""
Kinds of numbers as a class hierarchy with multiple inheritance.

Each hybrid has TWO parents: Prime plus one other category. Both parents
descend from Natural, so every hybrid sits at the bottom of a diamond.

Each class is a VALIDATED category: its constructor refuses numbers that
don't belong. That's what makes a class worth having here -- once an object
exists, its methods can rely on the guarantee (Prime.totient() can just
return n - 1, which is only true for primes).
"""
from __future__ import annotations

from math import isqrt


class NotInCategory(ValueError):
    """Raised when a number doesn't belong to the class you tried to build."""

    def __init__(self, n: int, category: str):
        super().__init__(f"{n} is not {category}")
        self.n, self.category = n, category


# ------------------------------------------------------------------ root --

class Natural:
    """A positive integer. The root of the hierarchy."""

    def __init__(self, n: int, **kwargs):
        # Cooperative multiple inheritance: pass leftovers up the MRO.
        super().__init__(**kwargs)
        if not isinstance(n, int) or n < 1:
            raise NotInCategory(n, "a natural number")
        self.n = n

    def __repr__(self) -> str:
        return f"{type(self).__name__}({self.n})"


# ------------------------------------------------------------ categories --
# Each category has:
#   rule(n)    a cheap yes/no test (a staticmethod, usable without an object)
#   __init__   which enforces the rule, then hands off to the next class in the MRO
#
# Note the constructors call Prime.rule(n), NOT self.rule(n). In a
# FibonacciPrime, self.rule would follow the MRO and find Prime.rule even
# inside Fibonacci.__init__ -- so Fibonacci would end up checking primality
# instead of Fibonacci-ness. Naming the class explicitly avoids that trap.

class Prime(Natural):
    @staticmethod
    def rule(n: int) -> bool:
        if n < 2:
            return False
        if n < 4:
            return True
        if n % 2 == 0 or n % 3 == 0:
            return False
        d = 5                       # every prime > 3 is 6k - 1 or 6k + 1
        while d * d <= n:
            if n % d == 0 or n % (d + 2) == 0:
                return False
            d += 6
        return True

    def __init__(self, n: int, **kwargs):
        if not Prime.rule(n):
            raise NotInCategory(n, "prime")
        super().__init__(n, **kwargs)

    def totient(self) -> int:
        """phi(p) = p - 1. Correct ONLY because the constructor checked primality."""
        return self.n - 1


class Fibonacci(Natural):
    @staticmethod
    def rule(n: int) -> bool:
        # n is a Fibonacci number exactly when 5n^2 + 4 or 5n^2 - 4 is a perfect square.
        def square(m: int) -> bool:
            return m >= 0 and isqrt(m) ** 2 == m
        return n >= 1 and (square(5 * n * n + 4) or square(5 * n * n - 4))

    def __init__(self, n: int, **kwargs):
        if not Fibonacci.rule(n):
            raise NotInCategory(n, "a Fibonacci number")
        super().__init__(n, **kwargs)
        a, b, i = 0, 1, 0
        while a < n:
            a, b, i = b, a + b, i + 1
        self.index = i              # n == F(index)

    def next_fibonacci(self) -> int:
        a, b = 0, 1
        while a <= self.n:
            a, b = b, a + b
        return a


class Mersenne(Natural):
    @staticmethod
    def rule(n: int) -> bool:
        return n >= 1 and (n + 1) & n == 0       # n + 1 is a power of two

    def __init__(self, n: int, **kwargs):
        if not Mersenne.rule(n):
            raise NotInCategory(n, "a Mersenne number (2^k - 1)")
        super().__init__(n, **kwargs)

    def exponent(self) -> int:
        """k such that n == 2**k - 1."""
        return (self.n + 1).bit_length() - 1


class SumOfTwoSquares(Natural):
    @staticmethod
    def find(n: int) -> tuple[int, int] | None:
        for a in range(1, isqrt(n // 2) + 1):
            b = isqrt(n - a * a)
            if a * a + b * b == n:
                return (a, b)
        return None

    @staticmethod
    def rule(n: int) -> bool:
        return SumOfTwoSquares.find(n) is not None

    def __init__(self, n: int, **kwargs):
        pair = SumOfTwoSquares.find(n)
        if pair is None:
            raise NotInCategory(n, "a sum of two positive squares")
        super().__init__(n, **kwargs)
        self.squares = pair          # n == a**2 + b**2


# ------------------------------------------------- hybrids: two parents --

class FibonacciPrime(Prime, Fibonacci):
    """MRO: FibonacciPrime -> Prime -> Fibonacci -> Natural.

    One call to FibonacciPrime(13) runs Prime's check, then Fibonacci's,
    then Natural's. Either parent can veto. The class body is empty: it
    gets totient() from Prime and index/next_fibonacci() from Fibonacci.
    """


class MersennePrime(Prime, Mersenne):
    def perfect_number(self) -> int:
        """Euclid: if 2^p - 1 is prime, then 2^(p-1) * (2^p - 1) is perfect.

        This method only makes sense with BOTH parents: it needs the exponent
        (from Mersenne) and the guarantee of primality (from Prime).
        """
        return 2 ** (self.exponent() - 1) * self.n


class TwoSquaresPrime(Prime, SumOfTwoSquares):
    """Fermat's two-square theorem says these are exactly 2 and the primes
    that leave remainder 1 when divided by 4. The program checks that."""


# Which hybrid goes with which second category (used by the search).
HYBRIDS = ((Fibonacci, FibonacciPrime), (Mersenne, MersennePrime),
           (SumOfTwoSquares, TwoSquaresPrime))
