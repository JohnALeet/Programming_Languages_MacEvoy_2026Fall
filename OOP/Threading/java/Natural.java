/*
 * Kinds of numbers, Java version.
 *
 * Java allows only ONE parent class, so the hierarchy is a single chain of
 * classes plus INTERFACES for the second category:
 *
 *     Natural  ->  PrimeNumber  ->  FibonacciPrime   (implements Fibonacci)
 *                               ->  MersennePrime    (implements Mersenne)
 *                               ->  TwoSquaresPrime  (implements SumOfTwoSquares)
 *
 * The Python version has Prime, Fibonacci, Mersenne and SumOfTwoSquares as
 * classes, and each one's constructor checks its own rule. A Java interface
 * can't do that: it has no constructor and no instance fields. It CAN have
 * static methods (the rule) and default methods (shared behavior). So each
 * hybrid's constructor has to call the interface's check itself.
 */

/** A positive integer, the root of the class chain. Fields are final: objects are
 *  immutable, so threads can share them safely. */
public class Natural {
    protected final long n;

    public Natural(long n) {
        if (n < 1) throw new NotInCategoryException(n, "a natural number");
        this.n = n;
    }

    public long value() { return n; }

    @Override public String toString() { return getClass().getSimpleName() + "(" + n + ")"; }
}
