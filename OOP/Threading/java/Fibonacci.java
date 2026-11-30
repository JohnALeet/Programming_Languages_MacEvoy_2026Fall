public interface Fibonacci {
    long value();

    /** n is a Fibonacci number exactly when 5n^2 + 4 or 5n^2 - 4 is a perfect square. */
    static boolean test(long n) {
        return n >= 1 && (isSquare(5 * n * n + 4) || isSquare(5 * n * n - 4));
    }

    private static boolean isSquare(long m) {
        if (m < 0) return false;
        long r = (long) Math.sqrt((double) m);
        while (r * r > m) r--;
        while ((r + 1) * (r + 1) <= m) r++;
        return r * r == m;
    }

    static void require(long n) { if (!test(n)) throw new NotInCategoryException(n, "a Fibonacci number"); }

    /** Position in the sequence: value() == F(index()). An interface can't store
     *  this in a field, so it's recomputed on every call. */
    default int index() {
        long a = 0, b = 1;
        int i = 0;
        while (a < value()) { long t = a + b; a = b; b = t; i++; }
        return i;
    }

    default long nextFibonacci() {
        long a = 0, b = 1;
        while (a <= value()) { long t = a + b; a = b; b = t; }
        return a;
    }
}
