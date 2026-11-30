public interface Mersenne {
    long value();

    static boolean test(long n) { return n >= 1 && ((n + 1) & n) == 0; }   // n + 1 is a power of two

    static void require(long n) { if (!test(n)) throw new NotInCategoryException(n, "a Mersenne number (2^k - 1)"); }

    /** k such that value() == 2^k - 1. */
    default int exponent() { return 63 - Long.numberOfLeadingZeros(value() + 1); }
}
