public class PrimeNumber extends Natural implements Prime {
    public PrimeNumber(long n) {
        super(n);               // Natural's check
        Prime.require(n);       // Prime's check: the class must call it, the interface can't
    }
}
