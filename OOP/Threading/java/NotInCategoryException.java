/** Thrown when a number doesn't belong to the class you tried to build. */
public class NotInCategoryException extends IllegalArgumentException {
    private static final long serialVersionUID = 1L;

    public NotInCategoryException(long n, String category) { super(n + " is not " + category); }
}
