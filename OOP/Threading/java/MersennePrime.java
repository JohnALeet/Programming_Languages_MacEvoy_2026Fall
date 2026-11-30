public class MersennePrime extends PrimeNumber implements Mersenne {
    public MersennePrime(long n) {
        super(n);
        Mersenne.require(n);
    }

    /** Euclid: if 2^p - 1 is prime, 2^(p-1) * (2^p - 1) is perfect. Needs both "parents":
     *  the exponent from Mersenne and the guarantee of primality from PrimeNumber. */
    public long perfectNumber() { return (1L << (exponent() - 1)) * value(); }
}
