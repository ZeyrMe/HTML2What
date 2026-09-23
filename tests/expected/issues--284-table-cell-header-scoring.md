```json
{
  "title": "example_size_t - Reference",
  "author": "",
  "site": "example.com",
  "published": ""
}
```

## example::size\_t

<table>
  <thead>
    <tr>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Defined in header &lt;cstddef&gt;</td>
      <td></td>
      <td></td>
    </tr>
    <tr>
      <td>Defined in header &lt;cstdlib&gt;</td>
      <td></td>
      <td></td>
    </tr>
    <tr>
      <td>%%DEFTABLE-CODE-0-TOKEN%%</td>
      <td></td>
      <td>(since C++17)</td>
    </tr>
  </tbody>
</table>

`example::size_t` is the unsigned integer type of the result of the `sizeof` operator. It is widely used to represent sizes and counts in portable code, and it can store the maximum size of any theoretically possible object on the target platform regardless of its declared type.

`example::size_t` is commonly used for array indexing and loop counting. Programs that use other types for array indexing may fail on large systems when the index exceeds the range those narrower types can represent without overflow.

### Notes

On most platforms `example::size_t` can safely store the value of any non-member pointer, in which case it is as wide as the platform's pointer type and can round-trip pointer values through integer arithmetic without loss of information.