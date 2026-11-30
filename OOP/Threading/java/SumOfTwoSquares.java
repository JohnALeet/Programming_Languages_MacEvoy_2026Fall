public interface SumOfTwoSquares {
    long value();

    /** {a, b} with a^2 + b^2 == n and 1 <= a <= b, or null if there is none. */
    static long[] find(long n) {
        for (long a = 1; 2 * a * a <= n; a++) {
            long rest = n - a * a;
            long b = (long) Math.sqrt((double) rest);
            while (b * b > rest) b--;
            while ((b + 1) * (b + 1) <= rest) b++;
            if (b * b == rest) return new long[] {a, b};
        }
        return null;
    }

    static boolean test(long n) { return find(n) != null; }

    static void require(long n) { if (!test(n)) throw new NotInCategoryException(n, "a sum of two positive squares"); }

    default long[] squares() { return find(value()); }
}
