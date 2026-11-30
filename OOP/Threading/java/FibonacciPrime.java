/** extends PrimeNumber (its one parent class) + implements Fibonacci (an interface). */
public class FibonacciPrime extends PrimeNumber implements Fibonacci {
    public FibonacciPrime(long n) {
        super(n);
        Fibonacci.require(n);
    }
}
