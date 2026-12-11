window.EXAMPLES = [
  {
    title: "1 · Class & objects",
    code: `class Contact:
    """A blueprint: every contact has a name, a phone number and an email."""

    def __init__(self, name, phone, email=None):
        self.name = name        # instance attributes live on each object
        self.phone = phone
        self.email = email

    def call(self):
        print(f"Calling {self.name} at {self.phone}...")

    def __repr__(self):
        return f"Contact(name={self.name!r}, phone={self.phone!r})"


# Each Contact(...) call builds a NEW object -> a new entry on the phone.
avi = Contact("Avi", "040 111 2222", "avi@example.com")
bob = Contact("Bob", "050 333 4444", "bob@example.com")
sara = Contact("Sara", "044 555 6666", "sara@example.com")

# Now try these in the terminal:
#   bob.email = "bob@work.example.com"   # change one object -> phone updates
#   avi.call()
#   del sara                             # last reference gone -> contact vanishes
`,
  },
  {
    title: "2 · Encapsulation & inheritance",
    code: `class Contact:
    def __init__(self, name, phone, email):
        self.name = name
        self.phone = phone              # goes through the property setter below
        self.email = email

    @property
    def phone(self):
        return self.__phone             # name-mangled to _Contact__phone

    @phone.setter
    def phone(self, value):
        digits = value.replace(" ", "")
        if not digits.isdigit() or len(digits) != 10:
            raise ValueError(f"{value!r} is not a valid 10-digit phone number")
        self.__phone = value

    @property
    def email_domain(self):
        return self.email.split("@")[1]


class BusinessContact(Contact):        # a BusinessContact IS A Contact
    def __init__(self, name, phone, email, company):
        super().__init__(name, phone, email)
        self.company = company


avi = Contact("Avi", "040 111 2222", "avi@example.com")
bob = Contact("Bob", "050 333 4444", "bob@example.com")
sara = BusinessContact("Sara", "044 555 6666", "sara@example.com", "Example Corp")

# Try:
#   bob.phone = "123"              # ValueError: the object protects its data
#   avi.email_domain
#   isinstance(sara, Contact)
#   BusinessContact.__mro__
`,
  },
  {
    title: "3 · Debugging with pdb",
    code: `class Contact:
    count = 0                     # class attribute: shared by ALL contacts

    def __init__(self, name, phone, email):
        breakpoint()              # pdb stops here. Try:  n  (next)   p self.__dict__   c  (continue)
        self.name = name          # watch the half-built object on the phone
        self.phone = phone
        self.email = email
        Contact.count += 1


class AddressBook:
    def __init__(self):
        self.contacts = []

    def add(self, name, phone, email):
        contact = Contact(name, phone, email)
        self.contacts.append(contact)
        return contact


book = AddressBook()
book.add("Avi", "040 111 2222", "avi@example.com")
book.add("Bob", "050 333 4444", "bob@example.com")
book.add("Sara", "044 555 6666", "sara@example.com")
print(f"{Contact.count} contacts in the book")
`,
  },
];
