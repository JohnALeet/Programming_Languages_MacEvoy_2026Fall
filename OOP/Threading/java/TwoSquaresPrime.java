/** Fermat's two-square theorem says these are exactly 2 and the primes that are 1 mod 4. */
public class TwoSquaresPrime extends PrimeNumber implements SumOfTwoSquares {
    public TwoSquaresPrime(long n) {
        super(n);
        SumOfTwoSquares.require(n);
    }

    @Override public String toString() {
        long[] s = squares();
        return n + "=" + s[0] + "^2+" + s[1] + "^2";
    }
}
