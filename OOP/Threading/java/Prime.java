/** Interface: static test() is the rule; default totient() is behavior an implementing class inherits. */
public interface Prime {
    long value();                       // supplied by Natural

    static boolean test(long n) {
        if (n < 2) return false;
        if (n < 4) return true;
        if (n % 2 == 0 || n % 3 == 0) return false;
        for (long d = 5; d * d <= n; d += 6) {          // primes > 3 are 6k +- 1
            if (n % d == 0 || n % (d + 2) == 0) return false;
        }
        return true;
    }

    static void require(long n) { if (!test(n)) throw new NotInCategoryException(n, "prime"); }

    /** phi(p) = p - 1. Correct only because the constructor checked primality. */
    default long totient() { return value() - 1; }
}
